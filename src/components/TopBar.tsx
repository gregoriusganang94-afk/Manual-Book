import { FileUp, PanelLeft, PanelRight, Sun, Moon } from 'lucide-react';
import { PWAInstallButton } from './PWAInstallButton';
import { UpdateStatusButton } from './UpdateStatusButton';
import { AppVersionInfo, UpdateStatus } from '../hooks/useAppUpdate';

interface AppUpdateProps {
  currentVersion: string;
  currentBuildId: string;
  currentBuiltAt: string;
  remoteInfo: AppVersionInfo | null;
  status: UpdateStatus;
  statusNote: string;
  lastCheckedAt: number | null;
  onCheckUpdate: () => void;
  onApplyUpdate: () => void;
  onForceResetCache: () => void;
}

interface TopBarProps {
  showLeftSidebar: boolean;
  showRightPanel: boolean;
  isDark: boolean;
  appUpdate: AppUpdateProps;
  onToggleLeftSidebar: () => void;
  onToggleRightPanel: () => void;
  onToggleDark: () => void;
  onOpenFile: () => void;
}

export function TopBar({
  showLeftSidebar,
  showRightPanel,
  isDark,
  appUpdate,
  onToggleLeftSidebar,
  onToggleRightPanel,
  onToggleDark,
  onOpenFile,
}: TopBarProps) {
  return (
    <header className="shrink-0 bg-white dark:bg-[#131924] border-b border-slate-200 dark:border-slate-800 pt-[env(safe-area-inset-top)] z-30">
      <div className="h-[54px] px-2 flex items-center justify-between gap-1">
        {/* Left: Sidebar toggle + Brand */}
        <div className="flex items-center gap-1 min-w-0 shrink-0">
          <button
            type="button"
            onClick={onToggleLeftSidebar}
            title={showLeftSidebar ? 'Tutup daftar file' : 'Buka daftar file'}
            aria-label={showLeftSidebar ? 'Tutup daftar file' : 'Buka daftar file'}
            className={`w-9 h-9 rounded-lg flex items-center justify-center transition-colors cursor-pointer shrink-0 ${
              showLeftSidebar
                ? 'text-slate-800 dark:text-slate-100 bg-slate-100 dark:bg-slate-800'
                : 'text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            <PanelLeft className="w-4 h-4" />
          </button>

          <span className="text-[15px] font-bold tracking-tight text-slate-900 dark:text-slate-50 whitespace-nowrap shrink-0">
            SkemaMesin
          </span>
        </div>

        {/* Right: Actions + single Open File button */}
        <div className="flex items-center gap-0.5 shrink-0">
          <PWAInstallButton />

          <UpdateStatusButton
            currentVersion={appUpdate.currentVersion}
            currentBuildId={appUpdate.currentBuildId}
            currentBuiltAt={appUpdate.currentBuiltAt}
            remoteInfo={appUpdate.remoteInfo}
            status={appUpdate.status}
            statusNote={appUpdate.statusNote}
            lastCheckedAt={appUpdate.lastCheckedAt}
            onCheckUpdate={appUpdate.onCheckUpdate}
            onApplyUpdate={appUpdate.onApplyUpdate}
            onForceResetCache={appUpdate.onForceResetCache}
          />

          <button
            type="button"
            onClick={onToggleDark}
            title={isDark ? 'Mode terang' : 'Mode gelap'}
            aria-label={isDark ? 'Mode terang' : 'Mode gelap'}
            className="w-9 h-9 rounded-lg flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer shrink-0"
          >
            {isDark ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>

          <button
            type="button"
            onClick={onOpenFile}
            title="Open File (PDF / Foto)"
            aria-label="Open File"
            className="inline-flex items-center gap-1.5 px-2.5 h-9 text-[12px] font-semibold text-white bg-blue-700 hover:bg-blue-800 active:bg-blue-900 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ml-0.5"
          >
            <FileUp className="w-3.5 h-3.5 shrink-0" />
            <span>Open File</span>
          </button>

          <button
            type="button"
            onClick={onToggleRightPanel}
            title={showRightPanel ? 'Tutup panel anotasi' : 'Buka panel anotasi'}
            aria-label={showRightPanel ? 'Tutup panel anotasi' : 'Buka panel anotasi'}
            className={`w-9 h-9 rounded-lg flex items-center justify-center transition-colors cursor-pointer shrink-0 ${
              showRightPanel
                ? 'text-slate-800 dark:text-slate-100 bg-slate-100 dark:bg-slate-800'
                : 'text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            <PanelRight className="w-4 h-4" />
          </button>
        </div>
      </div>
    </header>
  );
}
