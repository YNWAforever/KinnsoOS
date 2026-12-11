'use client';
import {useEffect, useRef, useState} from 'react';
import {shouldWarmOffline} from '../../lib/walks/offline';
import {walkChangeEvent} from '../../lib/walks/device-walks';

type InstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice?: Promise<{outcome: 'accepted' | 'dismissed'}>;
};

/** Offers the browser's install prompt only once this route is saved on the device. */
export function WalkInstall({walkId}:{walkId:string}) {
  const promptEvent = useRef<InstallPromptEvent | null>(null);
  const [available, setAvailable] = useState(false);
  const [installed, setInstalled] = useState(false);
  const [message, setMessage] = useState('');
  useEffect(() => {
    const saved = () => shouldWarmOffline((key: string) => localStorage.getItem(key), walkId);
    const onPrompt = (event: Event) => {
      event.preventDefault();
      promptEvent.current = event as InstallPromptEvent;
      setAvailable(saved());
    };
    const onInstalled = () => { setInstalled(true); promptEvent.current = null; setAvailable(false); };
    const onChange = () => setAvailable(saved() && Boolean(promptEvent.current));
    window.addEventListener('beforeinstallprompt', onPrompt);
    window.addEventListener('appinstalled', onInstalled);
    window.addEventListener(walkChangeEvent, onChange);
    return () => {
      window.removeEventListener('beforeinstallprompt', onPrompt);
      window.removeEventListener('appinstalled', onInstalled);
      window.removeEventListener(walkChangeEvent, onChange);
    };
  }, [walkId]);
  async function install() {
    const event = promptEvent.current;
    if (!event) return;
    await event.prompt().catch(() => undefined);
    const choice = await event.userChoice?.catch(() => null);
    promptEvent.current = null;
    setAvailable(false);
    setMessage(choice?.outcome === 'accepted' ? '已開始安裝。' : '可稍後再從瀏覽器選單安裝。');
  }
  if (installed || (!available && !message)) return null;
  return <div className="os-walk-install">
    {available && <button type="button" className="k-btn" onClick={() => void install()}>將路線加到主畫面</button>}
    {message && <p role="status">{message}</p>}
  </div>;
}
