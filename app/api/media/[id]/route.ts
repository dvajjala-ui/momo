import { bucket, db, identity, json } from '../../../../lib/momo-server';
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    if (!/^[0-9a-f-]{36}$/.test(id)) return new Response(null, { status: 404 });
    const publicPhoto = await db().prepare('SELECT id FROM gallery WHERE id=?').bind(id).first();
    if (!publicPhoto && !(await identity()))
      return json({ error: 'Sign in to view member photos.' }, 401);
    if (
      !publicPhoto &&
      !(await db().prepare('SELECT id FROM profiles WHERE photo=?').bind(id).first())
    )
      return new Response(null, { status: 404 });
    const obj = await bucket().get(id);
    if (!obj) return new Response(null, { status: 404 });
    return new Response(obj.body, {
      headers: {
        'Content-Type': obj.httpMetadata?.contentType || 'image/jpeg',
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  } catch {
    return new Response(null, { status: 503 });
  }
}
