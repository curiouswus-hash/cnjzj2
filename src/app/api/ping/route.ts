export const dynamic = 'force-dynamic';

export async function GET(): Promise<Response> {
  return Response.json({ ok: true, service: 'pre-sign-review' }, {
    headers: { 'Cache-Control': 'no-store' },
  });
}
