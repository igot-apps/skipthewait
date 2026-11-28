import { useEffect, useState } from 'react';
import QRCode from 'qrcode';

export function QR({ text, size = 160 }: { text: string; size?: number }) {
  const [src, setSrc] = useState('');
  useEffect(() => { QRCode.toDataURL(text, { margin: 1, width: size * 2 }).then(setSrc).catch(() => setSrc('')); }, [text, size]);
  return src ? <img src={src} width={size} height={size} alt="QR code" className="rounded" /> : <div style={{ width: size, height: size }} className="rounded bg-slate-100" />;
}
