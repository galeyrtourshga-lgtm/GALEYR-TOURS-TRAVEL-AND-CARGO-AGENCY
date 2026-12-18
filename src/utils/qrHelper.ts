import QRCode from 'qrcode';
import { buildQrVerifyUrl, normalizeVerificationCode } from './erpLogic.ts';

export function getVerifyLink(code: string): string {
  const clean = normalizeVerificationCode(code);
  if (!clean) return '';
  const origin = typeof window !== 'undefined' && window.location?.origin ? window.location.origin : '';
  return buildQrVerifyUrl(origin, clean);
}

export async function generateVerifyQrDataUrl(
  code: string,
  width = 180
): Promise<{ dataUrl: string; verifyUrl: string }> {
  const verifyUrl = getVerifyLink(code);
  if (!verifyUrl) {
    return { dataUrl: '', verifyUrl: '' };
  }
  try {
    const dataUrl = await QRCode.toDataURL(verifyUrl, {
      width,
      margin: 1,
      errorCorrectionLevel: 'M',
      color: {
        dark: '#0F294A',
        light: '#FFFFFF',
      },
    });
    return { dataUrl, verifyUrl };
  } catch {
    return { dataUrl: '', verifyUrl };
  }
}
