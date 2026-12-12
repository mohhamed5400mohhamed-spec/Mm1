// Utility: SHA-256 digest of PM PIN (client-side local lock only; never stores plaintext PIN)
export async function hashPmPin(username: string, pin: string): Promise<string> {
  const input = `${username.trim().toLowerCase()}::pm_pin::${pin}`;
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input));
    return Array.from(new Uint8Array(buf))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  let h = 0;
  for (let i = 0; i < input.length; i++) {
    h = (h * 31 + input.charCodeAt(i)) | 0;
  }
  return `fb-${h}`;
}

export function getPmPinStorageKey(username: string): string {
  return `hassanpro_pm_pin_v1_${username.trim().toLowerCase()}`;
}

export function hasPmPinEnabled(username: string): boolean {
  try {
    return Boolean(localStorage.getItem(getPmPinStorageKey(username)));
  } catch {
    return false;
  }
}

export function getPerChatPmPinKey(username: string, partnerUsername: string): string {
  return `hassanpro_pm_chat_pin_v1_${username.trim().toLowerCase()}__${partnerUsername.trim().toLowerCase()}`;
}

export function hasPerChatPmPin(username: string, partnerUsername: string): boolean {
  if (!username || !partnerUsername) return false;
  try {
    return Boolean(localStorage.getItem(getPerChatPmPinKey(username, partnerUsername)));
  } catch {
    return false;
  }
}

export async function verifyPerChatPmPin(username: string, partnerUsername: string, pin: string): Promise<boolean> {
  if (!/^\d{4}$/.test(pin)) return false;
  try {
    const saved = localStorage.getItem(getPerChatPmPinKey(username, partnerUsername));
    if (!saved) return false;
    const hashed = await hashPmPin(`${username.trim().toLowerCase()}::${partnerUsername.trim().toLowerCase()}`, pin);
    return saved === hashed;
  } catch {
    return false;
  }
}

export async function setPerChatPmPin(username: string, partnerUsername: string, pin: string): Promise<void> {
  const hashed = await hashPmPin(`${username.trim().toLowerCase()}::${partnerUsername.trim().toLowerCase()}`, pin);
  localStorage.setItem(getPerChatPmPinKey(username, partnerUsername), hashed);
}

export function removePerChatPmPin(username: string, partnerUsername: string): void {
  try {
    localStorage.removeItem(getPerChatPmPinKey(username, partnerUsername));
  } catch {}
}
