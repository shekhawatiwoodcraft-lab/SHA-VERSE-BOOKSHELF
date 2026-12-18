export const MAX_CHANNEL_NAME_LENGTH = 20;

export function getChannelNameLength(raw: string): number {
  return Array.from(String(raw ?? "")).length;
}

export function clampChannelNameInput(raw: string): string {
  const chars = Array.from(String(raw ?? ""));
  return chars.slice(0, MAX_CHANNEL_NAME_LENGTH).join("");
}

export function validateChannelName(raw: string):
  | { ok: true; name: string }
  | { ok: false; error: string } {
  const trimmed = String(raw ?? "").trim();
  const len = getChannelNameLength(trimmed);

  if (len === 0) {
    return { ok: false, error: "Channel name is required." };
  }
  if (len > MAX_CHANNEL_NAME_LENGTH) {
    return {
      ok: false,
      error: `Channel name cannot exceed ${MAX_CHANNEL_NAME_LENGTH} characters (currently ${len}).`,
    };
  }

  return { ok: true, name: trimmed };
}
