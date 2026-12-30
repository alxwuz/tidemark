// Linux is only used to try the app out, so there is no tray and there are no
// shortcuts for the whole system here.
#include "shell.h"

#include <gtk/gtk.h>
#include <stdlib.h>
#include <string.h>
#include <webkit2/webkit2.h>

static GtkWidget *window;
static WebKitWebView *view;
static gboolean hides;
static GApplication *app;

static void on_page(WebKitUserContentManager *m, WebKitJavascriptResult *r, gpointer d) {
    (void)m, (void)d;
    char *text = jsc_value_to_string(webkit_javascript_result_get_js_value(r));
    tide_tell('c', text, strlen(text));
    g_free(text);
}

static void on_file(WebKitURISchemeRequest *req, gpointer d) {
    (void)d;
    char path[4600];
    char *bytes = NULL;
    gsize len = 0;
    if (!tide_ui_path(path, sizeof path, webkit_uri_scheme_request_get_path(req)) ||
        !g_file_get_contents(path, &bytes, &len, NULL)) {
        GError *e = g_error_new_literal(G_IO_ERROR, G_IO_ERROR_NOT_FOUND, "not found");
        webkit_uri_scheme_request_finish_error(req, e);
        g_error_free(e);
        return;
    }
    GInputStream *in = g_memory_input_stream_new_from_data(bytes, (gssize)len, g_free);
    WebKitURISchemeResponse *res = webkit_uri_scheme_response_new(in, (gint64)len);
    SoupMessageHeaders *h = soup_message_headers_new(SOUP_MESSAGE_HEADERS_RESPONSE);
    soup_message_headers_append(h, "Content-Security-Policy", TIDE_CSP);
    webkit_uri_scheme_response_set_http_headers(res, h);
    webkit_uri_scheme_response_set_content_type(res, tide_mime(path));
    webkit_uri_scheme_request_finish_with_response(req, res);
    g_object_unref(res);
    g_object_unref(in);
}

static gboolean on_policy(WebKitWebView *v, WebKitPolicyDecision *d, WebKitPolicyDecisionType type, gpointer u) {
    (void)v, (void)u;
    if (type != WEBKIT_POLICY_DECISION_TYPE_NEW_WINDOW_ACTION) return FALSE;
    webkit_policy_decision_ignore(d);
    return TRUE;
}

static gboolean on_close(GtkWidget *w, GdkEvent *e, gpointer d) {
    (void)e, (void)d;
    if (hides) gtk_widget_hide(w); else tide_tell('q', NULL, 0);
    return TRUE;
}

static gboolean on_state(GtkWidget *w, GdkEventWindowState *e, gpointer d) {
    (void)w, (void)d;
    if (e->changed_mask & GDK_WINDOW_STATE_FULLSCREEN)
        tide_tell('f', e->new_window_state & GDK_WINDOW_STATE_FULLSCREEN ? "1" : "0", 1);
    if (e->changed_mask & (GDK_WINDOW_STATE_ICONIFIED | GDK_WINDOW_STATE_WITHDRAWN))
        tide_tell('v', e->new_window_state & (GDK_WINDOW_STATE_ICONIFIED | GDK_WINDOW_STATE_WITHDRAWN) ? "0" : "1", 1);
    return FALSE;
}

static void on_drop(GtkWidget *w, GdkDragContext *c, gint x, gint y, GtkSelectionData *data, guint info, guint time,
                    gpointer d) {
    (void)w, (void)c, (void)x, (void)y, (void)info, (void)time, (void)d;
    char **uris = gtk_selection_data_get_uris(data);
    GString *all = g_string_new(NULL);
    for (int i = 0; uris && uris[i]; i++) {
        char *path = g_filename_from_uri(uris[i], NULL, NULL);
        if (path) g_string_append_len(all, path, (gssize)strlen(path) + 1);
        g_free(path);
    }
    if (all->len) tide_tell('d', all->str, all->len);
    g_string_free(all, TRUE);
    g_strfreev(uris);
}

// Lets the tests press buttons.
static GtkWidget *on_test_view(WebKitAutomationSession *s, gpointer d) {
    (void)s, (void)d;
    return GTK_WIDGET(view);
}

static void on_test(WebKitWebContext *c, WebKitAutomationSession *s, gpointer d) {
    (void)c, (void)d;
    WebKitApplicationInfo *info = webkit_application_info_new();
    webkit_application_info_set_name(info, "tidemark");
    webkit_automation_session_set_application_info(s, info);
    webkit_application_info_unref(info);
    g_signal_connect(s, "create-web-view::window", G_CALLBACK(on_test_view), NULL);
}

static void on_page_close(WebKitWebView *v, gpointer d) {
    (void)v, (void)d;
    tide_tell('q', NULL, 0);
}

static void on_activate(GApplication *a, gpointer d) {
    (void)a, (void)d;
    gtk_window_present(GTK_WINDOW(window));
}

int32_t tide_open(const uint8_t *ui, size_t ui_len, const uint8_t *data, size_t data_len, const uint8_t *script,
                  size_t script_len) {
    if (!gtk_init_check(NULL, NULL)) return -1;
    char *folder = tide_copy(ui, ui_len);
    g_strlcpy(tide_ui, folder, sizeof tide_ui);
    free(folder);

    app = g_application_new("com.tidemark.desktop", G_APPLICATION_DEFAULT_FLAGS);
    if (g_application_register(app, NULL, NULL)) {
        if (g_application_get_is_remote(app)) {
            g_application_activate(app);
            g_dbus_connection_flush_sync(g_application_get_dbus_connection(app), NULL, NULL);
            return 0;
        }
        g_signal_connect(app, "activate", G_CALLBACK(on_activate), NULL);
    }

    char *base = tide_copy(data, data_len);
    WebKitWebsiteDataManager *store =
        webkit_website_data_manager_new("base-data-directory", base, "base-cache-directory", base, NULL);
    free(base);
    WebKitWebContext *context = webkit_web_context_new_with_website_data_manager(store);
    // The same address as the Tauri version, so what wallpapers saved is still there.
    webkit_web_context_register_uri_scheme(context, "tauri", on_file, NULL, NULL);
    WebKitSecurityManager *security = webkit_web_context_get_security_manager(context);
    webkit_security_manager_register_uri_scheme_as_secure(security, "tauri");
    webkit_security_manager_register_uri_scheme_as_cors_enabled(security, "tauri");

    gboolean dev = getenv("TIDEMARK_DEV") != NULL;
    webkit_web_context_set_automation_allowed(context, dev);
    g_signal_connect(context, "automation-started", G_CALLBACK(on_test), NULL);

    WebKitUserContentManager *content = webkit_user_content_manager_new();
    g_signal_connect(content, "script-message-received::tide", G_CALLBACK(on_page), NULL);
    webkit_user_content_manager_register_script_message_handler(content, "tide");
    char *js = tide_copy(script, script_len);
    WebKitUserScript *s = webkit_user_script_new(js, WEBKIT_USER_CONTENT_INJECT_TOP_FRAME,
                                                 WEBKIT_USER_SCRIPT_INJECT_AT_DOCUMENT_START, NULL, NULL);
    webkit_user_content_manager_add_script(content, s);
    webkit_user_script_unref(s);
    free(js);

    WebKitSettings *settings = webkit_settings_new_with_settings(
        "media-playback-requires-user-gesture", FALSE, "enable-developer-extras", dev,
        "enable-write-console-messages-to-stdout", dev, NULL);
    view = g_object_new(WEBKIT_TYPE_WEB_VIEW, "web-context", context, "user-content-manager", content, "settings",
                        settings, "is-controlled-by-automation", dev, NULL);
    GdkRGBA sea = {0x0d / 255.0, 0x22 / 255.0, 0x26 / 255.0, 1};
    webkit_web_view_set_background_color(view, &sea);
    g_signal_connect(view, "decide-policy", G_CALLBACK(on_policy), NULL);

    g_signal_connect(view, "close", G_CALLBACK(on_page_close), NULL);

    window = gtk_window_new(GTK_WINDOW_TOPLEVEL);
    gtk_window_set_title(GTK_WINDOW(window), "Tidemark");
    gtk_window_set_default_size(GTK_WINDOW(window), 1120, 720);
    gtk_widget_set_size_request(window, 720, 520);
    gtk_container_add(GTK_CONTAINER(window), GTK_WIDGET(view));
    g_signal_connect(window, "delete-event", G_CALLBACK(on_close), NULL);
    g_signal_connect(window, "window-state-event", G_CALLBACK(on_state), NULL);
    gtk_drag_dest_set(GTK_WIDGET(view), GTK_DEST_DEFAULT_ALL, NULL, 0, GDK_ACTION_COPY);
    gtk_drag_dest_add_uri_targets(GTK_WIDGET(view));
    g_signal_connect(view, "drag-data-received", G_CALLBACK(on_drop), NULL);
    return 1;
}

void tide_run(void) {
    webkit_web_view_load_uri(view, "tauri://localhost/");
    gtk_widget_show_all(window);
    gtk_main();
}

static void pick(const char *kind) {
    const char *title = kind + strlen(kind) + 1;
    const char *start = title + strlen(title) + 1;
    const char *endings = start + strlen(start) + 1;
    gboolean folder = !strcmp(kind, "folder");
    GtkFileChooserNative *n = gtk_file_chooser_native_new(
        title, GTK_WINDOW(window), folder ? GTK_FILE_CHOOSER_ACTION_SELECT_FOLDER : GTK_FILE_CHOOSER_ACTION_OPEN, NULL,
        NULL);
    GtkFileChooser *c = GTK_FILE_CHOOSER(n);
    gtk_file_chooser_set_select_multiple(c, !strcmp(kind, "files"));
    if (*start) gtk_file_chooser_set_current_folder(c, start);
    if (*endings) {
        GtkFileFilter *f = gtk_file_filter_new();
        char **list = g_strsplit(endings, ",", 0);
        for (int i = 0; list[i]; i++) {
            char *p = g_strdup_printf("*.%s", list[i]);
            gtk_file_filter_add_pattern(f, p);
            g_free(p);
        }
        g_strfreev(list);
        gtk_file_chooser_add_filter(c, f);
    }
    GString *all = g_string_new(NULL);
    if (gtk_native_dialog_run(GTK_NATIVE_DIALOG(n)) == GTK_RESPONSE_ACCEPT) {
        GSList *files = gtk_file_chooser_get_filenames(c);
        for (GSList *f = files; f; f = f->next) g_string_append_len(all, f->data, (gssize)strlen(f->data) + 1);
        g_slist_free_full(files, g_free);
    }
    g_object_unref(n);
    tide_tell('p', all->str, all->len);
    g_string_free(all, TRUE);
}

struct Order {
    uint32_t what;
    size_t len;
    char *text;
};

static gboolean on_order(gpointer p) {
    struct Order *o = p;
    gboolean on = o->text[0] == '1';
    switch (o->what) {
    case 'j': webkit_web_view_evaluate_javascript(view, o->text, (gssize)o->len, NULL, NULL, NULL, NULL, NULL); break;
    case 's': gtk_window_present(GTK_WINDOW(window)); break;
    case 'f': (on ? gtk_window_fullscreen : gtk_window_unfullscreen)(GTK_WINDOW(window)); break;
    case 'h': hides = on; break;
    case 'o': pick(o->text); break;
    case 'u': gtk_show_uri_on_window(GTK_WINDOW(window), o->text, GDK_CURRENT_TIME, NULL); break;
    case 'k': tide_tell('e', NULL, 0); break;
    case 'n': {
        GNotification *n = g_notification_new(o->text);
        g_notification_set_body(n, o->text + strlen(o->text) + 1);
        if (g_application_get_dbus_connection(app)) g_application_send_notification(app, NULL, n);
        g_object_unref(n);
        break;
    }
    case 'w': {
        const char *argv[] = {"aplay", "-q", "-", NULL};
        GSubprocess *s = g_subprocess_newv(argv, G_SUBPROCESS_FLAGS_STDIN_PIPE | G_SUBPROCESS_FLAGS_STDERR_SILENCE, NULL);
        GBytes *b = g_bytes_new(o->text, o->len);
        if (s) g_subprocess_communicate_async(s, b, NULL, NULL, NULL);
        g_bytes_unref(b);
        break;
    }
    case 'q': exit(0);
    }
    free(o->text);
    free(o);
    return G_SOURCE_REMOVE;
}

void tide_send(uint32_t what, const uint8_t *bytes, size_t len) {
    struct Order *o = malloc(sizeof *o);
    *o = (struct Order){what, len, tide_copy(bytes, len)};
    g_idle_add(on_order, o);
}
