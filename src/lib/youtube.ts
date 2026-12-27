export interface Track {
  videoId: string | null;
  listId: string | null;
}

const HOSTS = ['youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com', 'youtu.be', 'www.youtube-nocookie.com'];

/** Reads a YouTube or YouTube Music link. Throws a message to show the user. */
export function parseLink(text: string): Track {
  const input = text.trim();
  let url: URL;
  try {
    url = new URL(/^https?:\/\//i.test(input) ? input : `https://${input}`);
  } catch {
    throw new Error('Paste a full YouTube or YouTube Music link.');
  }
  if (!HOSTS.includes(url.hostname.toLowerCase())) {
    throw new Error('Only YouTube and YouTube Music links work here.');
  }

  const path = url.pathname.split('/').filter(Boolean);
  let video = url.searchParams.get('v');
  if (url.hostname === 'youtu.be') video = path[0] ?? null;
  else if (['shorts', 'live', 'embed', 'v'].includes(path[0])) video = path[1] ?? null;
  const videoId = video && /^[\w-]{11}$/.test(video) ? video : null;

  let list = url.searchParams.get('list');
  // YouTube Music shows playlists as /browse/VL<id>.
  if (path[0] === 'browse' && path[1]?.startsWith('VL')) list = path[1].slice(2);
  let listId = list && /^[\w-]{2,64}$/.test(list) ? list : null;

  // Mixes are made per viewer, and Liked / Watch later are private: neither embeds.
  if (listId && (/^RD(?!CLAK)/.test(listId) || ['LL', 'LM', 'WL'].includes(listId))) {
    if (!videoId) throw new Error("Mixes and private lists can't play outside YouTube. Paste a public playlist or a song.");
    listId = null;
  }
  if (!videoId && !listId) throw new Error('That link has no song or playlist in it. Open the song and copy its link.');
  return { videoId, listId };
}

export function watchUrl({ videoId, listId }: Track): string {
  const url = new URL(videoId ? 'https://www.youtube.com/watch' : 'https://www.youtube.com/playlist');
  if (videoId) url.searchParams.set('v', videoId);
  if (listId) url.searchParams.set('list', listId);
  return url.href;
}

/** What a player error code means, in words. */
export function errorText(code: number): string {
  switch (code) {
    case 2:
      return 'That link is not valid.';
    case 5:
      return 'The YouTube player had a problem with this one.';
    case 100:
      return 'This video was removed or is private.';
    case 101:
    case 150:
      return "The owner doesn't allow this one to play outside YouTube.";
    default:
      return "YouTube couldn't play this one here.";
  }
}
