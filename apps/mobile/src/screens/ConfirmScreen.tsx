import React, { useEffect, useState } from 'react';
import { Pressable } from 'react-native';
import { Screen, Text, Card, Row, Button, Divider, formatINR } from '../components/ui';
import { TaskDescription } from '../components/TaskDescription';
import { ReportProblemSheet } from '../components/ReportProblemSheet';
import { HelpWithTask } from '../components/HelpWithTask';
import { ActionBar, FormPage, FormSection } from '../components/FormPage';
import { useLayout } from '../lib/layout';
import { useTheme } from '../providers/ThemeProvider';
import { useNav } from '../providers/NavProvider';
import { useApp } from '../providers/AppStateProvider';
import { reportError } from '../lib/errors';
import { releaseReady } from '../lib/payStep';
import { ConfirmDialog, LoadFailed } from '../components/kit';
import { askChangesWords, releaseWords } from '../lib/consequences';
import { isHunt } from '../lib/hunt';
import {
  confirmRelease as confirmReleaseOnServer,
  requestRevision,
  getTaskDetail,
  type TaskDetail,
} from '../data/api';

/**
 * Poster flow: confirm work done → release escrow. Design parity with
 * docs/design/_design_source.jsx lines 769-785 (`confirmRelease`,
 * `releaseRows`, `proofNote`). Not the lock-quote screen — that's EscrowScreen.
 * TaskDrop takes a flat worker commission (the worker_commission_pct setting),
 * applied in Postgres on release.
 * Deliberately NOT surfaced here: the poster sees what they put in escrow and
 * nothing that lets them derive our cut, so don't reintroduce the worker's net
 * figure on this screen (or in its toast) — the same applies to ActiveScreen's
 * confirm button. Commission belongs in the admin analytics view.
 */


/** The design stores task.price/task.escrow as rupee strings like '₹4,200'. */
function parseRupeeStringToMinor(value?: string): number | null {
  if (!value) return null;
  const n = parseInt(value.replace(/[^0-9]/g, ''), 10);
  return Number.isFinite(n) ? n * 100 : null;
}

/** "2 days 4 hrs" style countdown to the task auto-confirming on its own. */
function countdown(iso: string | null): string {
  if (!iso) return '—';
  const ms = new Date(iso).getTime() - Date.now();
  if (!Number.isFinite(ms) || ms <= 0) return 'any moment';
  const hours = Math.floor(ms / 3_600_000);
  const days = Math.floor(hours / 24);
  if (days >= 1) return days + (days === 1 ? ' day ' : ' days ') + (hours % 24) + ' hrs';
  if (hours >= 1) return hours + (hours === 1 ? ' hr' : ' hrs');
  return Math.max(1, Math.floor(ms / 60_000)) + ' min';
}
export function ConfirmScreen() {
  const t = useTheme();
  const { desktop } = useLayout();
  const { params, go } = useNav();
  const { openTask, escrow, setMoney, setDone, celebrate, flash } = useApp();

  const title = typeof params.title === 'string' ? params.title : (openTask?.title ?? null);

  const taskId = typeof params.taskId === 'string' ? params.taskId : null;
  const [busy, setBusy] = useState(false);
  const [detail, setDetail] = useState<TaskDetail | null>(null);
  const [reporting, setReporting] = useState(false);
  const [asking, setAsking] = useState<'release' | 'changes' | null>(null);
  // The amount held comes from the server. Until it is known, nothing can be released (review A10).
  const [loading, setLoading] = useState(taskId !== null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [reloadTick, setReloadTick] = useState(0);

  useEffect(() => {
    if (!taskId) return;
    let alive = true;
    setLoading(true);
    setLoadFailed(false);
    getTaskDetail(taskId)
      .then((d) => {
        if (!alive) return;
        setDetail(d);
        setLoading(false);
      })
      .catch((e) => {
        reportError(e, 'money');
        if (!alive) return;
        setLoadFailed(true);
        setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [taskId, reloadTick]);

  const escrowMinor =
    detail?.assignment?.escrow_minor ??
    (typeof params.escrowMinor === 'number'
      ? params.escrowMinor
      : parseRupeeStringToMinor(openTask?.escrow));

  // What the poster sees is their own side of the deal: the amount they put in
  // escrow and when it settles on its own. The commission split is the
  // platform's business and is applied in Postgres — showing the worker's net
  // here let anyone read our cut straight off the screen.
  const releaseRows = [
    { label: 'Held safely', value: escrowMinor === null ? '—' : formatINR(escrowMinor) },
    { label: 'Auto-confirms in', value: countdown(detail?.task.auto_complete_at ?? null) },
  ];

  const askForChanges = async () => {
    if (busy) return;
    if (!taskId) return;
    setBusy(true);
    try {
      await requestRevision(taskId);
      celebrate('Sent back for changes');
      go('orders');
    } catch (e) {
      flash(e instanceof Error ? e.message : 'Could not send that back');
    } finally {
      setBusy(false);
    }
  };

  const startDispute = () => {
    if (busy) return;
    if (!taskId) return;
    setReporting(true);
  };
  // Only the server's figure counts here: a dash next to a live release button is not allowed (A10).
  const canRelease = releaseReady({ loading, failed: loadFailed, heldMinor: detail?.assignment?.escrow_minor });

  const handleConfirm = async () => {
    if (busy) return;
    // Without a real task there is nothing to release. It used to skip the
    // server call and still lower the escrow and celebrate "Escrow released",
    // which is a success message for something that never happened.
    if (!taskId) return;
    if (!canRelease) return;
    setBusy(true);
    try {
      // The commission split happens in Postgres. Paying the worker never adds to the poster's balance; only the held escrow goes down.
      await confirmReleaseOnServer(taskId);
      setMoney('escrow', Math.max(0, escrow - (escrowMinor ?? 0)));
      if (title) setDone(title, 2);
      // Not the worker's net — that figure is our commission made visible.
      celebrate('Payment released');
      go('review', { title: title ?? '', taskId, side: 'hire', ...(escrowMinor ? { price: formatINR(escrowMinor) } : {}) });
    } catch (e) {
      flash(e instanceof Error ? e.message : 'Could not release the payment');
    } finally {
      setBusy(false);
    }
  };

  const heading = (
    <>
      <Text color="accent" variant="label" style={{ marginTop: desktop ? 0 : 8 }}>
        CONFIRM WORK
      </Text>
      <Text variant="h1" style={{ marginTop: 4, marginBottom: desktop ? 0 : t.spacing.lg }}>
        {title ?? "No task selected"}
      </Text>
    </>
  );

  const asked = (
    <Card style={{ backgroundColor: t.colors.surface2, borderColor: 'transparent', marginBottom: t.spacing.lg }}>
      <Text variant="label" color="muted" style={{ marginBottom: 4 }}>
        WHAT YOU ASKED FOR
      </Text>
      {detail?.task.description?.trim() ? (
        <TaskDescription text={detail.task.description} title={detail.task.title} size="sm" />
      ) : (
        <Text variant="body">The worker marked this done. Check the work before you release the payment.</Text>
      )}
    </Card>
  );

  const rowsCard = loadFailed ? (
    <LoadFailed title="Couldn’t load the amount held" onRetry={() => setReloadTick((n) => n + 1)} style={{ marginBottom: desktop ? 0 : t.spacing.lg }} />
  ) : (
    <Card style={{ marginBottom: desktop ? 0 : t.spacing.lg }}>
      {releaseRows.map((row, i) => (
        <React.Fragment key={row.label}>
          <Row justify="space-between" style={{ paddingVertical: i === 0 ? 4 : 10 }}>
            <Text color="muted" variant="label">
              {row.label}
            </Text>
            <Text
              variant={i === 1 ? 'h3' : 'label'}
              color={i === 1 ? 'accent' : 'text'}
            >
              {row.value}
            </Text>
          </Row>
          {i < releaseRows.length - 1 && <Divider />}
        </React.Fragment>
      ))}
    </Card>
  );

  const note = (
    <Card style={{ backgroundColor: t.colors.accentSoft, borderColor: t.colors.accentBorder, marginBottom: desktop ? 0 : t.spacing.xl }}>
      <Text variant="body" style={{ color: t.colors.accentDeep }}>
        Check the work first. Releasing pays the {detail && isHunt(detail.task) ? 'finder' : 'worker'} and closes this task.
      </Text>
    </Card>
  );

  const confirmButton = (
    <Button
      label={busy ? 'Releasing…' : 'Approve and release payment'}
      onPress={() => (taskId && !busy ? setAsking('release') : undefined)}
      disabled={!!taskId && !canRelease}
    />
  );
  // A find is never sent back for changes (migration 337).
  const hunt = detail ? isHunt(detail.task) : false;
  const changesButton = hunt ? null : (
    <Button
      label="Request changes"
      variant="secondary"
      style={desktop ? undefined : { marginTop: t.spacing.md }}
      onPress={() => (taskId && !busy ? setAsking('changes') : undefined)}
    />
  );
  const reportLink = (
    <Pressable
      onPress={startDispute}
      accessibilityRole="button"
      accessibilityLabel="Report a problem"
      style={desktop ? { alignSelf: 'flex-start', padding: t.spacing.sm } : { marginTop: t.spacing.lg, alignItems: 'center', padding: t.spacing.sm }}
    >
      <Text variant="label" color="signal">
        Report a problem
      </Text>
    </Pressable>
  );
  const reportSheet = (
    <>
      <ConfirmDialog
        visible={asking !== null}
        {...(asking === 'changes'
          ? askChangesWords()
          : releaseWords({ held: formatINR(escrowMinor ?? 0), hunt, canAskChanges: !hunt, repeats: Boolean(detail?.task.repeat_every) }))}
        onCancel={() => setAsking(null)}
        onConfirm={() => {
          const what = asking;
          setAsking(null);
          void (what === 'changes' ? askForChanges() : handleConfirm());
        }}
      />
      <ReportProblemSheet
        taskId={taskId}
        visible={reporting}
        onClose={() => setReporting(false)}
        onReported={() => go('orders')}
      />
    </>
  );

  if (!desktop) {
    return (
      <Screen scroll>
        {heading}
        {asked}
        {rowsCard}
        {note}
        {confirmButton}
        {changesButton}
        {reportLink}
        <HelpWithTask taskId={taskId} title={title} />
        {reportSheet}
      </Screen>
    );
  }

  // Desktop: the heading, what was asked and the note on the card; the same two money rows in the side column; the buttons in the action bar.
  return (
    <Screen padded={false}>
      <FormPage
        aside={rowsCard}
        actions={
          <ActionBar
            hint={
              <>
                {reportLink}
                <HelpWithTask taskId={taskId} title={title} align="start" />
              </>
            }
          >
            {changesButton}
            {confirmButton}
          </ActionBar>
        }
      >
        <FormSection first>{heading}</FormSection>
        <FormSection>
          {asked}
          {note}
        </FormSection>
      </FormPage>
      {reportSheet}
    </Screen>
  );
}
