import nodemailer from 'nodemailer';
import { plantillaCredenciales } from './MailProvider.js';

export class SmtpMailProvider {
  constructor(cfg) {
    this.from = cfg.mailFrom;
    this.simulado = false;
    this.brevoApiKey = process.env.BREVO_API_KEY;

    if (!this.brevoApiKey) {
      this.transport = nodemailer.createTransport({
        host: cfg.smtp.host,
        port: cfg.smtp.port,
        secure: cfg.smtp.port === 465,
        auth: cfg.smtp.user ? { user: cfg.smtp.user, pass: cfg.smtp.pass } : undefined,
        connectionTimeout: 5000,
        greetingTimeout: 5000,
        socketTimeout: 6000,
      });
    }
  }

  async enviarCredenciales(datos) {
    const { asunto, texto } = plantillaCredenciales(datos);

    // 1. Vía API HTTPS de Brevo (puerto 443, compatible con Render Free)
    if (this.brevoApiKey) {
      const senderEmail = this.extractEmail(this.from);
      const res = await fetch('https://api.brevo.com/v3/smtp/email', {
        method: 'POST',
        headers: {
          'accept': 'application/json',
          'api-key': this.brevoApiKey,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          sender: { name: 'Sistema Consulta Ciudadano', email: senderEmail },
          to: [{ email: datos.para, name: datos.nombres }],
          subject: asunto,
          textContent: texto,
        }),
        signal: AbortSignal.timeout(8000),
      });

      if (!res.ok) {
        const detalle = await res.text().catch(() => '');
        throw new Error(`Error Brevo (${res.status}): ${detalle}`);
      }
      return;
    }

    // 2. Fallback SMTP tradicional (local o servidores sin bloqueo de puertos)
    await this.transport.sendMail({
      from: this.from,
      to: datos.para,
      subject: asunto,
      text: texto,
    });
  }

  extractEmail(fromValue) {
    if (!fromValue) return 'jdcr14052006@gmail.com';
    const match = fromValue.match(/<([^>]+)>/);
    return match ? match[1].trim() : fromValue.trim();
  }
}