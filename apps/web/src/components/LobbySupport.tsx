/// <reference types="vite/client" />

import { useState } from 'react';
import { RaceDialog } from './RaceDialog.js';

const [supportQrUrl] = Object.values(import.meta.glob<string>('../assets/pitwall-support-qr.jpg', {
  eager: true,
  import: 'default',
  query: '?url',
}));

export function LobbySupport() {
  const [open, setOpen] = useState(false);
  if (!supportQrUrl) return null;

  return (
    <>
      <button type="button" className="lobby-support-trigger" aria-haspopup="dialog" onClick={() => setOpen(true)}>
        <span aria-hidden="true">♡</span> 支持本站
      </button>
      <RaceDialog open={open} titleId="lobby-support-title" testId="lobby-support-dialog" className="lobby-support-dialog" onDismiss={() => setOpen(false)}>
        <header className="race-dialog-header">
          <h2 id="lobby-support-title">支持 Pitwall</h2>
          <button type="button" className="race-dialog-close" data-dialog-focus onClick={() => setOpen(false)}>
            关闭 <kbd>Esc</kbd>
          </button>
        </header>
        {open && (
          <div className="lobby-support-content">
            <img src={supportQrUrl} alt="Pitwall 微信打赏收款码" width="449" height="430" />
            <p>微信扫码自愿打赏。手机上可保存收款码后，在微信里识别。</p>
            <a href={supportQrUrl} download="Pitwall-收款码.jpg">保存收款码</a>
          </div>
        )}
      </RaceDialog>
    </>
  );
}
