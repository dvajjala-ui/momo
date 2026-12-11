import { env } from 'cloudflare:workers';
import { deviceUser } from './device-session';
import { imageSanitizerConfigured, sanitizeUploadedImage } from './image-sanitizer';
export function db() {
  if (!env.DB) throw new Error('Community storage is temporarily unavailable.');
  return env.DB;
}
export function bucket() {
  if (!env.BUCKET) throw new Error('Photo storage is temporarily unavailable.');
  return env.BUCKET;
}
const settings = env as unknown as Record<string, string | undefined>;
// Every deployment uses the same site-owned, pseudonymous device session. The
// browser never supplies a role or trusted identity header.
export async function identity(): Promise<{
  userId: string;
  email: string;
  displayName: string;
  fullName: string | null;
  host?: boolean;
} | null> {
  return deviceUser(settings.HOST_PASSCODE);
}
export function isAdmin(user: Awaited<ReturnType<typeof identity>>) {
  return user?.host === true;
}
export function photosEnabled() {
  return !!env.BUCKET;
}
export function uploadsEnabled() {
  return photosEnabled() && imageSanitizerConfigured(settings);
}
export function processPhoto(bytes: Uint8Array, type: string) {
  return sanitizeUploadedImage(bytes, type, settings);
}
export function json(data: unknown, status = 200, extra: Record<string, string> = {}) {
  return Response.json(data, {
    status,
    headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...extra },
  });
}
export function sameOrigin(req: Request) {
  const origin = req.headers.get('origin');
  return !!origin && origin === new URL(req.url).origin;
}
export function str(x: unknown, min: number, max: number) {
  if (typeof x !== 'string' || x.trim().length < min || x.trim().length > max)
    throw new Error(`Please enter between ${min} and ${max} characters.`);
  return x.trim();
}
export async function readBounded(req: Request, limit: number) {
  if (Number(req.headers.get('content-length') || 0) > limit)
    throw new Error('Please use a smaller request.');
  const reader = req.body?.getReader();
  if (!reader) return new Uint8Array();
  const chunks: Uint8Array[] = [];
  let length = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    length += value.byteLength;
    if (length > limit) {
      await reader.cancel();
      throw new Error('Please use a smaller request.');
    }
    chunks.push(value);
  }
  const data = new Uint8Array(length);
  let offset = 0;
  for (const c of chunks) {
    data.set(c, offset);
    offset += c.length;
  }
  return data;
}
export async function requestReference(id: string, created: number) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(id + ':' + created));
  return (
    'MM-' +
    Array.from(new Uint8Array(bytes))
      .slice(0, 5)
      .map((x) => x.toString(16).padStart(2, '0'))
      .join('')
      .toUpperCase()
  );
}
