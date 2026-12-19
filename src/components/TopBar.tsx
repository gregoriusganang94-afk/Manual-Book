import { FolderOpen, FilePlus2, PanelLeft, PanelRight, Sun, Moon } from 'lucide-react';
import { DocFile } from '../types/doc';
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
  folderName: string;
  activeDoc: DocFile | null;
  activePage: number;
  showLeftSidebar: boolean;
  showRightPanel: boolean;
  isDark: boolean;
  appUpdate: AppUpdateProps;
  onToggleLeftSidebar: () => void;
  onToggleRightPanel: () => void;
  onToggleDark: () => void;
  onOpenFolder: () => void;
  onOpenFiles: () => void;
}

export function TopBar({
  folderName,
  activeDoc,
  activePage,
  showLeftSidebar,
  showRightPanel,
  isDark,
  appUpdate,
  onToggleLeftSidebar,
  onToggleRightPanel,
  onToggleDark,
  onOpenFolder,
  onOpenFiles,
}: TopBarProps) {
  return (
    <header className="h-14 shrink-0 bg-white dark:bg-[#131924] border-b border-slate-200 dark:border-slate-800 px-2.5 sm:px-4 flex items-center justify-between gap-2 sm:gap-6 z-30">
      {/* Zone 1: Brand + sidebar toggle */}
      <div className="flex items-center gap-2 sm:gap-3 shrink-0">
        <button
          type="button"
          onClick={onToggleLeftSidebar}
          title={showLeftSidebar ? 'Sembunyikan daftar file' : 'Tampilkan daftar file'}
          aria-label={showLeftSidebar ? 'Sembunyikan daftar file' : 'Tampilkan daftar file'}
          className={`w-9 h-9 rounded-lg flex items-center justify-center transition-colors cursor-pointer ${
            showLeftSidebar
              ? 'text-slate-800 dark:text-slate-100 bg-slate-100 dark:bg-slate-800'
              : 'text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
          }`}
        >
          <PanelLeft className="w-4 h-4" />
        </button>

        <span className="text-[17px] font-bold tracking-tight text-slate-900 dark:text-slate-50 whitespace-nowrap shrink-0">
          SkemaMesin
        </span>
      </div>

      {/* Zone 2: Contextual folder / file breadcrumb */}
      <div className="min-w-0 flex-1 hidden sm:flex items-center justify-center gap-2 text-[13px] text-slate-500 dark:text-slate-400 overflow-hidden">
        <span className="truncate max-w-[180px] whitespace-nowrap">{folderName}</span>
        {activeDoc && (
          <>
            <span aria-hidden="true" className="text-slate-300 dark:text-slate-600">
              /
            </span>
            <span className="font-medium text-slate-900 dark:text-slate-100 truncate max-w-[320px] whitespace-nowrap">
              {activeDoc.name}
            </span>
            {activeDoc.kind === 'pdf' && activeDoc.pageCount > 1 && (
              <>
                <span aria-hidden="true" className="text-slate-300 dark:text-slate-600">
                  ·
                </span>
                <span className="font-mono text-xs tabular-nums whitespace-nowrap">
                  Hal {activePage}/{activeDoc.pageCount}
                </span>
              </>
            )}
          </>
        )}
      </div>

      {/* Zone 3: Actions */}
      <div className="flex items-center gap-1 sm:gap-2 shrink-0">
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
          title={isDark ? 'Mode terang' : 'Mode gelap ruang kontrol'}
          aria-label={isDark ? 'Mode terang' : 'Mode gelap ruang kontrol'}
          className="w-9 h-9 rounded-lg flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
        >
          {isDark ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
        </button>

        <button
          type="button"
          onClick={onOpenFiles}
          className="hidden md:inline-flex items-center gap-2 px-3 py-2 text-[13px] font-medium text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <FilePlus2 className="w-4 h-4" />
          <span>Tambah File</span>
        </button>

        <button
          type="button"
          onClick={onOpenFolder}
          title="Buka Folder"
          aria-label="Buka Folder"
          className="inline-flex items-center gap-2 px-2.5 sm:px-3.5 py-2 text-[13px] font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <FolderOpen className="w-4 h-4" />
          <span className="hidden sm:inline">Buka Folder</span>
        </button>

        <button
          type="button"
          onClick={onToggleRightPanel}
          title={showRightPanel ? 'Sembunyikan panel anotasi' : 'Tampilkan panel anotasi'}
          aria-label={showRightPanel ? 'Sembunyikan panel anotasi' : 'Tampilkan panel anotasi'}
          className={`w-9 h-9 rounded-lg flex items-center justify-center transition-colors cursor-pointer ${
            showRightPanel
              ? 'text-slate-800 dark:text-slate-100 bg-slate-100 dark:bg-slate-800'
              : 'text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
          }`}
        >
          <PanelRight className="w-4 h-4" />
        </button>
      </div>
    </header>
  );
}
