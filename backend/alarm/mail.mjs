import nodemailer from 'nodemailer';
import { alertMessage } from './alert-message.mjs';

export { alertMessage };

export function smtpMailer({ host, port, from, username, password, local = false }) {
  if (local && !['localhost', '127.0.0.1'].includes(host)) throw new Error('Local SMTP must use loopback');
  const transport = nodemailer.createTransport({
    host, port, secure: !local && port === 465,
    ignoreTLS: local, requireTLS: !local && port !== 465,
    auth: username ? { user: username, pass: password } : undefined,
    connectionTimeout: 5000, greetingTimeout: 5000, socketTimeout: 10000
  });
  return async (monitor, event) => {
    const result = await transport.sendMail({
      from, to: { address: event.recipient, name: '' },
      messageId: '<' + event.id + '@heartbeat.monitor>',
      ...alertMessage(monitor, event)
    });
    if (!result.accepted.length) throw new Error('SMTP did not accept the recipient');
  };
}
