interface Env {
  ASSETS: {
    fetch: (request: Request) => Promise<Response>;
  };
  RESEND_API_KEY?: string;
  FROM_EMAIL?: string;
  TO_EMAIL?: string;
}

const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Accept',
};

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function isValidEmail(value: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === '/api/enquiry') {
      if (request.method === 'OPTIONS') {
        return new Response(null, { status: 204, headers: CORS_HEADERS });
      }

      if (request.method !== 'POST') {
        return new Response(JSON.stringify({ ok: false, error: 'Method not allowed' }), {
          status: 405,
          headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
        });
      }

      try {
        const body = (await request.json()) as Record<string, unknown>;

        // Silent success if bot tripped the honeypot
        if (typeof body.website_url === 'string' && body.website_url.trim() !== '') {
          return new Response(JSON.stringify({ ok: true }), {
            status: 200,
            headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
          });
        }

        const subject =
          typeof body._subject === 'string' && body._subject.trim()
            ? body._subject.trim()
            : 'New Nexora Cleaning Website Enquiry';

        const replyTo =
          typeof body._replyto === 'string' && isValidEmail(body._replyto.trim())
            ? body._replyto.trim()
            : undefined;

        // Build clean key-value rows excluding internal _* and honeypot fields
        const entries = Object.entries(body).filter(
          ([key, val]) =>
            !key.startsWith('_') &&
            key !== 'website_url' &&
            val !== undefined &&
            val !== null &&
            String(val).trim() !== ''
        );

        const rowsHtml = entries
          .map(([key, val]) => {
            const label = escapeHtml(key.replace(/_/g, ' '));
            const rawVal = String(val);
            const isCodeBlock = key === 'Ready_For_nexoraData_ts';
            const formattedVal = isCodeBlock
              ? `<pre style="margin:0;padding:10px;background:#0f172a;color:#e2e8f0;border-radius:8px;font-size:12px;overflow-x:auto;">${escapeHtml(rawVal)}</pre>`
              : escapeHtml(rawVal).replace(/\n/g, '<br/>');
            return `
              <tr>
                <td style="padding:10px 14px;border-bottom:1px solid #e2e8f0;font-weight:700;color:#0f172a;width:180px;vertical-align:top;background:#f8fafc;">${label}</td>
                <td style="padding:10px 14px;border-bottom:1px solid #e2e8f0;color:#334155;vertical-align:top;">${formattedVal}</td>
              </tr>`;
          })
          .join('');

        const html = `
          <div style="font-family:Inter,Arial,sans-serif;max-width:640px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:16px;overflow:hidden;">
            <div style="background:#071126;padding:20px 24px;color:#ffffff;">
              <div style="font-size:12px;font-weight:700;letter-spacing:0.12em;text-transform:uppercase;color:#10C0FF;">Nexora Cleaning Co • Perth WA</div>
              <h2 style="margin:6px 0 0;font-size:20px;font-weight:800;color:#ffffff;">${escapeHtml(subject)}</h2>
            </div>
            <table style="width:100%;border-collapse:collapse;font-size:14px;">
              ${rowsHtml}
            </table>
            <div style="padding:14px 24px;background:#f8fafc;font-size:12px;color:#64748b;">
              Sent directly via nexoracleaning.au Cloudflare Worker
            </div>
          </div>
        `;

        const text = [
          subject,
          '----------------------------------------',
          ...entries.map(([key, val]) => `${key.replace(/_/g, ' ')}: ${String(val)}`),
        ].join('\n');

        if (!env.RESEND_API_KEY) {
          return new Response(
            JSON.stringify({
              ok: false,
              error: 'RESEND_API_KEY secret is not configured in Cloudflare Worker settings.',
            }),
            {
              status: 500,
              headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
            }
          );
        }

        const fromEmail = env.FROM_EMAIL || 'Nexora Cleaning Co <info@nexoracleaning.au>';
        const toEmail = env.TO_EMAIL || 'info@nexoracleaning.au';

        const resendPayload: Record<string, unknown> = {
          from: fromEmail,
          to: [toEmail],
          subject,
          html,
          text,
        };
        if (replyTo) {
          resendPayload.reply_to = replyTo;
        }

        const resendRes = await fetch('https://api.resend.com/emails', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${env.RESEND_API_KEY}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(resendPayload),
        });

        if (!resendRes.ok) {
          const errText = await resendRes.text();
          return new Response(
            JSON.stringify({ ok: false, error: 'Email provider error', details: errText }),
            {
              status: 502,
              headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
            }
          );
        }

        const resendJson = (await resendRes.json()) as { id?: string };
        return new Response(JSON.stringify({ ok: true, id: resendJson.id }), {
          status: 200,
          headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
        });
      } catch (err) {
        return new Response(
          JSON.stringify({
            ok: false,
            error: err instanceof Error ? err.message : 'Invalid request payload',
          }),
          {
            status: 400,
            headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
          }
        );
      }
    }

    return env.ASSETS.fetch(request);
  },
};
