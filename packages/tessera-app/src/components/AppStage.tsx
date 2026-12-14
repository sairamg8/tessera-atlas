import { AppAuxPanels } from "./AppAuxPanels";
import { BoardPanel } from "./BoardPanel";
import { DeskPanel } from "./DeskPanel";
import { FocusBar } from "./FocusBar";
import { SettingsPanel } from "./SettingsPanel";
import { TablePanel } from "./TablePanel";
import { TodosView } from "./TodosView";
import { ZenEditorPanel } from "./ZenEditorPanel";

export type AppStageProps = Parameters<typeof TablePanel>[0]
  & Parameters<typeof BoardPanel>[0]
  & Parameters<typeof DeskPanel>[0]
  & Parameters<typeof AppAuxPanels>[0]
  & Parameters<typeof SettingsPanel>[0]
  & Omit<Parameters<typeof ZenEditorPanel>[0], "autoStartNewTasks" | "hasActiveFocus">
  & Parameters<typeof FocusBar>[0];

export function AppStage(props: AppStageProps) {
  const {
    prefs, setPrefs, snapshot, filteredItems, overdueItems, workspaceClusters, boardTabs, activeFocus,
    androidUi, focusSheetOpen, setFocusSheetOpen,
    askDialog, commitNewItem, showToast, openNewDraftInZen, applyItemUpdateWithWip,
    openItemInZen, handleStartFocus, handleRollOverOverdue, setSnapshot, workspaceItems, deskTabs, zenTarget,
    handleCreateTether, handleEditTether, handleDeleteTether, workspaceSessions,
    setBoardWizardPreset, setBoardWizardOpen, toneSettings,
    ambientPlaying, setAmbientPlaying, snapshotRef, syncStateRef,
    setSyncState, setPendingConflicts, activeFocusUpdatedAtRef, setActiveFocus,
    setZenTarget, allocateNextKeyNum, item, saveSignal,
    zenDirtyRef, activeFocusRef, setPreviewAttachment, handleSaveZenDraft,
    attemptCloseZen, duplicateDraftInZen, recoverDeletedDraft,
    activeFocusItem, handleHoldOrBlockFocus, handleCompleteFocus, handleContinueOvertime,
    handleStopFocus, handleExtendFocus,
    activeBreak, breakPrompt, onStartBreak, onToggleBreak, onExtendBreak, onDismissBreak, onDismissBreakPrompt,
    onStopAlarm, onOpenFocusComplete, onActiveAndroidColChange
  } = props;
  return (
      <main className="stage-main">
        {prefs.view === "todos" && (
          <TodosView
            items={workspaceItems}
            overdueItems={overdueItems}
            workspaces={snapshot.workspaces}
            activeWorkspaceId={prefs.activeWorkspaceId}
            defaultWorkspaceId={snapshot.workspaces.find((w) => !w.deletedAt)?.id ?? "ws_personal"}
            activeFocus={activeFocus}
            autoCarryForward={prefs.autoCarryForwardTodos !== false}
            onRollOverOverdue={handleRollOverOverdue}
            onCreateInline={(payload, opts) => {
              commitNewItem(payload, opts);
              showToast("Added todo");
            }}
            onUpdateItem={applyItemUpdateWithWip}
            onSelectItem={(id) => void openItemInZen(id)}
            onStartFocus={(id) => void handleStartFocus(id)}
          />
        )}
        <TablePanel
          prefs={prefs}
          setPrefs={setPrefs}
          snapshot={snapshot}
          filteredItems={filteredItems}
          workspaceSessions={workspaceSessions}
          overdueItems={overdueItems}
          workspaceClusters={workspaceClusters}
          boardTabs={boardTabs}
          activeFocus={activeFocus}
          androidUi={androidUi}
          askDialog={askDialog}
          commitNewItem={commitNewItem}
          showToast={showToast}
          openNewDraftInZen={openNewDraftInZen}
          applyItemUpdateWithWip={applyItemUpdateWithWip}
          openItemInZen={openItemInZen}
          handleStartFocus={handleStartFocus}
          handleRollOverOverdue={handleRollOverOverdue}
        />

        <BoardPanel
          prefs={prefs}
          setPrefs={setPrefs}
          snapshot={snapshot}
          filteredItems={filteredItems}
          workspaceSessions={workspaceSessions}
          overdueItems={overdueItems}
          boardTabs={boardTabs}
          activeFocus={activeFocus}
          androidUi={androidUi}
          askDialog={askDialog}
          setSnapshot={setSnapshot}
          applyItemUpdateWithWip={applyItemUpdateWithWip}
          openItemInZen={openItemInZen}
          handleStartFocus={handleStartFocus}
          openNewDraftInZen={openNewDraftInZen}
          handleRollOverOverdue={handleRollOverOverdue}
          onActiveAndroidColChange={onActiveAndroidColChange}
        />

        <DeskPanel
          prefs={prefs}
          setPrefs={setPrefs}
          snapshot={snapshot}
          filteredItems={filteredItems}
          workspaceItems={workspaceItems}
          overdueItems={overdueItems}
          workspaceClusters={workspaceClusters}
          deskTabs={deskTabs}
          activeFocus={activeFocus}
          zenTarget={zenTarget}
          askDialog={askDialog}
          setSnapshot={setSnapshot}
          showToast={showToast}
          openItemInZen={openItemInZen}
          applyItemUpdateWithWip={applyItemUpdateWithWip}
          openNewDraftInZen={openNewDraftInZen}
          handleCreateTether={handleCreateTether}
          handleEditTether={handleEditTether}
          handleStartFocus={handleStartFocus}
          handleRollOverOverdue={handleRollOverOverdue}
        />

        <AppAuxPanels
          prefs={prefs}
          snapshot={snapshot}
          filteredItems={filteredItems}
          workspaceSessions={workspaceSessions}
          setPrefs={setPrefs}
          setSnapshot={setSnapshot}
          setBoardWizardPreset={setBoardWizardPreset}
          setBoardWizardOpen={setBoardWizardOpen}
          showToast={showToast}
          openItemInZen={openItemInZen}
          applyItemUpdateWithWip={applyItemUpdateWithWip}
        />

        <SettingsPanel
          prefs={prefs}
          toneSettings={toneSettings}
          ambientPlaying={ambientPlaying}
          setAmbientPlaying={setAmbientPlaying}
          setPrefs={setPrefs}
          snapshot={snapshot}
          snapshotRef={snapshotRef}
          syncStateRef={syncStateRef}
          setSnapshot={setSnapshot}
          setSyncState={setSyncState}
          setPendingConflicts={setPendingConflicts}
          activeFocusUpdatedAtRef={activeFocusUpdatedAtRef}
          activeFocus={activeFocus}
          setActiveFocus={setActiveFocus}
          setZenTarget={setZenTarget}
          allocateNextKeyNum={allocateNextKeyNum}
          askDialog={askDialog}
          showToast={showToast}
        />

        <ZenEditorPanel
          item={item}
          zenTarget={zenTarget}
          snapshot={snapshot}
          snapshotRef={snapshotRef}
          mediaSettings={prefs.mediaSettings}
          autoStartNewTasks={prefs.autoStartNewTasks !== false}
          hasActiveFocus={Boolean(activeFocus)}
          saveSignal={saveSignal}
          zenDirtyRef={zenDirtyRef}
          activeFocusRef={activeFocusRef}
          setActiveFocus={setActiveFocus}
          setSnapshot={setSnapshot}
          setZenTarget={setZenTarget}
          setPrefs={setPrefs}
          setBoardWizardPreset={setBoardWizardPreset}
          setBoardWizardOpen={setBoardWizardOpen}
          setPreviewAttachment={setPreviewAttachment}
          handleSaveZenDraft={handleSaveZenDraft}
          duplicateDraftInZen={duplicateDraftInZen}
          recoverDeletedDraft={recoverDeletedDraft}
          attemptCloseZen={attemptCloseZen}
          openItemInZen={openItemInZen}
          handleCreateTether={handleCreateTether}
          handleEditTether={handleEditTether}
          handleDeleteTether={handleDeleteTether}
          askDialog={askDialog}
          showToast={showToast}
        />

        <FocusBar
          activeFocus={activeFocus}
          activeFocusItem={activeFocusItem}
          setActiveFocus={setActiveFocus}
          onTogglePause={() => {
            if (activeFocusItem) void handleStartFocus(activeFocusItem);
          }}
          handleContinueOvertime={handleContinueOvertime}
          handleHoldOrBlockFocus={handleHoldOrBlockFocus}
          handleCompleteFocus={handleCompleteFocus}
          handleExtendFocus={handleExtendFocus}
          handleStopFocus={handleStopFocus}
          activeBreak={activeBreak}
          breakPrompt={breakPrompt}
          onStartBreak={onStartBreak}
          onToggleBreak={onToggleBreak}
          onExtendBreak={onExtendBreak}
          onDismissBreak={onDismissBreak}
          onDismissBreakPrompt={onDismissBreakPrompt}
          onStopAlarm={onStopAlarm}
          onOpenFocusComplete={onOpenFocusComplete}
          androidUi={androidUi}
          focusSheetOpen={focusSheetOpen}
          setFocusSheetOpen={setFocusSheetOpen}
        />

      </main>
  );
}
