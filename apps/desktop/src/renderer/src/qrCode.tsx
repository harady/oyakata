import qrcode from 'qrcode-generator'
import { t } from './i18n'

/** A QR code, drawn as one SVG path. */
export default function QrCode(props: { text: string }) {
  const qr = qrcode(0, 'M')
  qr.addData(props.text)
  qr.make()
  const n = qr.getModuleCount()
  let d = ''
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr.isDark(r, c)) d += `M${c + 4} ${r + 4}h1v1h-1z`
  return (
    <svg className="mobile-qr" viewBox={`0 0 ${n + 8} ${n + 8}`} role="img" aria-label={t('Pairing code')} data-text={props.text}>
      <rect width={n + 8} height={n + 8} fill="#fff" />
      <path d={d} fill="#000" />
    </svg>
  )
}
