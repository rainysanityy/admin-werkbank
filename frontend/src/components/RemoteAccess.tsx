/** Remote Access: SSH und RDP teilen sich einen Menüpunkt; die Reiter wechseln zwischen beiden. */
import { useEffect } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import { Icon } from './Icon';

const KEY = 'werkbank-remote-access';

export const isRemoteAccess = (path: string) => /^\/(ssh|rdp)(\/|$)/.test(path);

/** Ziel des Menüpunkts: zuletzt genutzte Seite, damit SSH- wie RDP-Nutzende mit einem Klick dort sind */
export function remoteAccessLink(): string {
  try { return localStorage.getItem(KEY) === 'rdp' ? '/rdp' : '/ssh'; } catch { return '/ssh'; }
}

export function RemoteTabs() {
  const { pathname } = useLocation();
  useEffect(() => {
    try { localStorage.setItem(KEY, pathname.startsWith('/rdp') ? 'rdp' : 'ssh'); } catch { /* Speicher gesperrt: Standard SSH */ }
  }, [pathname]);
  return (
    <nav className="tabs" aria-label="Remote Access">
      <NavLink to="/ssh" className="tab"><Icon name="terminal" size={20} /> SSH</NavLink>
      <NavLink to="/rdp" className="tab"><Icon name="desktop" size={20} /> RDP</NavLink>
    </nav>
  );
}
