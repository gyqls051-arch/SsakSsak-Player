export interface MediaTagged {
  videoPath: string;
  videoId?: string | null;
}

export function mediaKeyOf(item: MediaTagged): string {
  return item.videoId ?? item.videoPath;
}

export function currentMediaKey(videoId: string | null | undefined, videoPath: string | null | undefined): string | null {
  return videoId ?? videoPath ?? null;
}

export function matchesMedia(item: MediaTagged, key: string | null | undefined): boolean {
  return key != null && mediaKeyOf(item) === key;
}
