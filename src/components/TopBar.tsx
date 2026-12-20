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
    <header className="relative shrink-0 bg-white dark:bg-[#131924] border-b border-slate-200/90 dark:border-slate-800 pt-[env(safe-area-inset-top)] z-30 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
      <div className="h-[56px] pl-[max(0.5rem,env(safe-area-inset-left))] pr-[max(0.5rem,env(safe-area-inset-right))] flex items-center justify-between gap-1.5">
        {/* Left: Sidebar toggle + Brand */}
        <div className="flex items-center gap-1.5 min-w-0">
          <button
            type="button"
            onClick={onToggleLeftSidebar}
            title={showLeftSidebar ? 'Tutup daftar file' : 'Buka daftar file'}
            aria-label={showLeftSidebar ? 'Tutup daftar file' : 'Buka daftar file'}
            className={`w-9 h-9 rounded-xl flex items-center justify-center transition-colors cursor-pointer shrink-0 ${
              showLeftSidebar
                ? 'text-blue-700 dark:text-blue-300 bg-blue-50 dark:bg-blue-950/60'
                : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            <PanelLeft className="w-[18px] h-[18px]" />
          </button>

          <div className="flex items-center gap-2 min-w-0">
            <img
              src="/icon.svg"
              alt=""
              aria-hidden="true"
              className="w-6 h-6 rounded-md shrink-0 hidden min-[370px]:block"
            />
            <span className="text-[15.5px] font-bold tracking-tight text-slate-900 dark:text-slate-50 whitespace-nowrap truncate">
              SkemaMesin
            </span>
          </div>
        </div>

        {/* Right: Actions + single Open File button */}
        <div className="flex items-center gap-1 shrink-0">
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
            className="w-9 h-9 rounded-xl flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer shrink-0"
          >
            {isDark ? <Sun className="w-[18px] h-[18px]" /> : <Moon className="w-[18px] h-[18px]" />}
          </button>

          <button
            type="button"
            onClick={onOpenFile}
            title="Open File (PDF / Foto)"
            aria-label="Open File"
            className="inline-flex items-center gap-1.5 px-3 h-9 text-[12.5px] font-semibold text-white bg-blue-700 hover:bg-blue-800 active:bg-blue-900 rounded-xl shadow-xs transition-colors whitespace-nowrap shrink-0 cursor-pointer ml-0.5"
          >
            <FileUp className="w-3.5 h-3.5 shrink-0" />
            <span>Open File</span>
          </button>

          <button
            type="button"
            onClick={onToggleRightPanel}
            title={showRightPanel ? 'Tutup panel anotasi' : 'Buka panel anotasi'}
            aria-label={showRightPanel ? 'Tutup panel anotasi' : 'Buka panel anotasi'}
            className={`w-9 h-9 rounded-xl flex items-center justify-center transition-colors cursor-pointer shrink-0 ${
              showRightPanel
                ? 'text-blue-700 dark:text-blue-300 bg-blue-50 dark:bg-blue-950/60'
                : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            <PanelRight className="w-[18px] h-[18px]" />
          </button>
        </div>
      </div>
    </header>
  );
}
