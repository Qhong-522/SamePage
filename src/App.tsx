import { useCallback, useEffect, useState } from 'react';
import { NetworkSettingsModal } from './components/NetworkSettingsFields';
import { ProfileModal } from './components/ProfileModal';
import { ToastStack } from './components/ToastStack';
import {
  loadAiSettings,
  loadNetworkSettings,
  loadReaderPrefs,
  loadUserProfile,
  saveAiSettings,
  saveHostRoomSession,
  saveNetworkSettings,
  saveReaderPrefs,
  saveUserProfile,
} from './storage/prefs';
import type {
  AiSettings,
  AppRoute,
  BookRecord,
  NetworkSettings,
  ReaderPrefs,
  ToastMessage,
  UserProfile,
} from './types';
import { createId, generateRoomCode } from './utils/hash';
import { navigateHash, parseHashRoute } from './utils/route';
import { HomeView } from './views/HomeView';
import { ReaderView, type HostLaunchPayload } from './views/ReaderView';

export function App() {
  const [route, setRoute] = useState<AppRoute>(() => parseHashRoute(window.location.hash));
  const [profile, setProfile] = useState<UserProfile>(() => loadUserProfile());
  const [prefs, setPrefs] = useState<ReaderPrefs>(() => loadReaderPrefs());
  const [networkSettings, setNetworkSettings] = useState<NetworkSettings>(() =>
    loadNetworkSettings(),
  );
  const [aiSettings, setAiSettings] = useState<AiSettings>(() => loadAiSettings());

  const [profileOpen, setProfileOpen] = useState(false);
  const [networkOpen, setNetworkOpen] = useState(false);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  const [hostLaunch, setHostLaunch] = useState<HostLaunchPayload | null>(null);
  const [soloPreload, setSoloPreload] = useState<{ record: BookRecord; data: ArrayBuffer } | null>(
    null,
  );

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', prefs.theme);
  }, [prefs.theme]);

  useEffect(() => {
    const onHashChange = () => {
      setRoute(parseHashRoute(window.location.hash));
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  const pushToast = useCallback(
    (
      text: string,
      tone: 'default' | 'success' | 'warning' | 'error' = 'default',
      dotColor?: string,
    ) => {
      const id = createId('tst');
      setToasts((prev) => [...prev.slice(-3), { id, text, tone, dotColor }]);
      window.setTimeout(() => {
        setToasts((prev) => prev.filter((item) => item.id !== id));
      }, 3200);
    },
    [],
  );

  const handleSaveProfile = useCallback(
    (next: UserProfile) => {
      setProfile(next);
      saveUserProfile(next);
      pushToast('共读名片已更新', 'success', next.color);
    },
    [pushToast],
  );

  const handleChangePrefs = useCallback((patch: Partial<ReaderPrefs>) => {
    setPrefs((prev) => {
      const next = { ...prev, ...patch };
      saveReaderPrefs(next);
      return next;
    });
  }, []);

  const handleChangeNetwork = useCallback((next: NetworkSettings) => {
    setNetworkSettings(next);
    saveNetworkSettings(next);
  }, []);

  const handleChangeAiSettings = useCallback((patch: Partial<AiSettings>) => {
    setAiSettings((prev) => {
      const next = { ...prev, ...patch };
      saveAiSettings(next);
      return next;
    });
  }, []);

  const handleCreateRoom = useCallback(
    (book: BookRecord, password: string, data?: ArrayBuffer) => {
      const roomId = generateRoomCode();
      saveHostRoomSession({
        roomId,
        bookHash: book.hash,
        password,
        createdAt: Date.now(),
      });
      setHostLaunch({
        roomId,
        bookHash: book.hash,
        password,
        initialRecord: data ? book : undefined,
        initialData: data,
      });
      setSoloPreload(null);
      navigateHash({ view: 'room', roomId });
      setRoute({ view: 'room', roomId });
    },
    [],
  );

  const handleOpenSolo = useCallback((book: BookRecord, data?: ArrayBuffer) => {
    setHostLaunch(null);
    setSoloPreload(data ? { record: book, data } : null);
    navigateHash({ view: 'solo', bookHash: book.hash });
    setRoute({ view: 'solo', bookHash: book.hash });
  }, []);

  const handleJoinRoom = useCallback((roomId: string) => {
    setHostLaunch(null);
    setSoloPreload(null);
    navigateHash({ view: 'room', roomId });
    setRoute({ view: 'room', roomId });
  }, []);

  const handlePromoteSoloToRoom = useCallback(
    (record: BookRecord, data: ArrayBuffer) => {
      handleCreateRoom(record, '', data);
      pushToast('已转为共读房间，点击右上角即可复制邀请链接', 'success');
    },
    [handleCreateRoom, pushToast],
  );

  const handleBackHome = useCallback(() => {
    setHostLaunch(null);
    setSoloPreload(null);
    navigateHash({ view: 'home' });
    setRoute({ view: 'home' });
  }, []);

  return (
    <div className="h-full w-full overflow-x-hidden">
      {route.view === 'home' ? (
        <HomeView
          profile={profile}
          theme={prefs.theme}
          onChangeTheme={(theme) => handleChangePrefs({ theme })}
          onOpenProfile={() => setProfileOpen(true)}
          onOpenNetworkSettings={() => setNetworkOpen(true)}
          onCreateRoom={handleCreateRoom}
          onOpenSolo={handleOpenSolo}
          onJoinRoom={handleJoinRoom}
          onToast={pushToast}
        />
      ) : (
        <ReaderView
          mode={route.view}
          soloBookHash={route.view === 'solo' ? route.bookHash : undefined}
          soloPreload={soloPreload}
          roomId={route.view === 'room' ? route.roomId : undefined}
          hostLaunch={hostLaunch}
          profile={profile}
          prefs={prefs}
          networkSettings={networkSettings}
          aiSettings={aiSettings}
          onChangePrefs={handleChangePrefs}
          onChangeNetwork={handleChangeNetwork}
          onChangeAiSettings={handleChangeAiSettings}
          onOpenProfile={() => setProfileOpen(true)}
          onOpenNetworkModal={() => setNetworkOpen(true)}
          onPromoteSoloToRoom={handlePromoteSoloToRoom}
          onBackHome={handleBackHome}
          onToast={pushToast}
        />
      )}

      <ProfileModal
        open={profileOpen}
        profile={profile}
        onClose={() => setProfileOpen(false)}
        onSave={handleSaveProfile}
      />

      <NetworkSettingsModal
        open={networkOpen}
        value={networkSettings}
        onChange={handleChangeNetwork}
        onClose={() => setNetworkOpen(false)}
      />

      <ToastStack toasts={toasts} />
    </div>
  );
}
export default App;
