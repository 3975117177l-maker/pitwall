/// <reference types="vite/client" />

import { RaceDialog } from './RaceDialog.js';

const [supportQrUrl] = Object.values(import.meta.glob<string>('../assets/pitwall-support-qr.jpg', {
  eager: true,
  import: 'default',
  query: '?url',
}));

export function SupportTrigger({ onOpen, lobby = false }: { onOpen: () => void; lobby?: boolean }) {
  if (!supportQrUrl) return null;
  const label = lobby ? '支持本站' : '支持开发';
  return (
    <button type="button" className="support-trigger" data-testid="support-trigger" aria-haspopup="dialog"
      aria-label={label} title={label} onClick={onOpen}>
      <svg className="support-heart" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M8 13.4s-4.8-3.05-5.75-5.7A3.15 3.15 0 0 1 8 4.45a3.15 3.15 0 0 1 5.75 3.25C12.8 10.35 8 13.4 8 13.4Z" />
      </svg>
      <span className="support-label">{label}</span>
    </button>
  );
}

export function SupportDialog({ open, onDismiss }: { open: boolean; onDismiss: () => void }) {
  if (!supportQrUrl) return null;
  return (
    <RaceDialog open={open} titleId="lobby-support-title" testId="lobby-support-dialog"
      className="lobby-support-dialog" onDismiss={onDismiss}>
      <header className="race-dialog-header">
        <h2 id="lobby-support-title">支持 Pitwall 开发</h2>
        <button type="button" className="race-dialog-close" data-dialog-focus onClick={onDismiss}>
          关闭 <kbd>Esc</kbd>
        </button>
      </header>
      {open && (
        <div className="lobby-support-content">
          <img src={supportQrUrl} alt="Pitwall 微信打赏收款码" width="449" height="430" />
          <div className="support-details">
            <p>微信扫码自愿打赏，支持 Pitwall 持续开发。感谢每一位游玩和支持 Pitwall 的朋友！</p>
            <a href={supportQrUrl} download="Pitwall-收款码.jpg">保存收款码</a>
            <p>手机保存图片后，可在微信中识别收款码。</p>
          </div>
        </div>
      )}
    </RaceDialog>
  );
}
