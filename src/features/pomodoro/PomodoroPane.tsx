import { useMemo, useState, useSyncExternalStore } from "react";
import {
  Pause,
  Play,
  Square,
  RotateCcw,
  ChevronDown,
  CalendarDays,
  Settings2,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/controls";
import { DateTimePicker } from "../../components/ui/date-picker";
import {
  Collapsible,
  CollapsibleTrigger,
  CollapsibleContent,
} from "../../components/ui/collapsible";
import { Progress } from "../../components/ui/progress";
import { t, useLocale } from "../../lib/i18n";
import { native } from "../../lib/desktop";
import {
  byWorkspace,
  elapsed,
  totals,
  validSettings,
  type FocusRecord,
  type PomodoroSession,
  type TimerSettings,
} from "./pomodoro-session";
const statusText = {
  running: "认真工作中",
  paused: "手动暂停",
  complete: "倒计时完成",
  stopped: "手动结束",
  interrupted: "未结束（上次保存）",
};
const eventText = {
  start: "开始",
  pause: "手动暂停",
  resume: "继续专注",
  complete: "倒计时完成",
  stop: "手动结束",
  save: "标注已保存",
};
function stamp(time: number) {
  return new Date(time).toLocaleString(undefined, {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });
}
export function clockText(ms: number) {
  const seconds = Math.ceil(Math.max(0, ms) / 1000);
  return `${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
}
export function focusNotice(
  kind: "reminder" | "complete",
  record: FocusRecord,
  ordinal?: number,
) {
  const count = totals([record]);
  toast(
    t(
      kind === "complete" ? "这一轮完成啦，休息一下！" : "认真工作的你，超棒！",
    ),
    {
      id: `pomodoro-reminder-${record.id}`,
      position: "top-right",
      duration: record.settings.toastSeconds * 1000,
      className: "app-toast focus-toast",
      icon: (
        <span className="focus-toast-emoji" aria-hidden="true">
          {kind === "complete" ? "🥳" : "🧑‍💻"}
        </span>
      ),
      description:
        (ordinal ? `${t("番茄钟 {0}", [ordinal])} · ` : "") +
        t("{0} 个文件 · 新增 {1} · 编辑 {2} · 删除 {3}", [count.files, count.added, count.edited, count.deleted]),
    },
  );
}
function Counts({
  records,
  from,
  to,
  compact = false,
}: {
  records: FocusRecord[];
  from?: number;
  to?: number;
  compact?: boolean;
}) {
  const count = useMemo(() => totals(records, from, to), [records, from, to]);
  const metrics = [
    [t("标注文件"), count.files], [t("新增标注数"), count.added],
    [t("编辑标注数"), count.edited], [t("删除标注数"), count.deleted],
  ] as const;
  if (compact) return <span className="focus-counts-compact">
    {metrics.map(([label, value], i) => <span key={label}>{i > 0 && " · "}{label} <strong>{value}</strong></span>)}
  </span>;
  return <div className="focus-counts">{metrics.map(([label, value]) =>
    <div key={label}><strong>{value}</strong><span>{label}</span></div>)}</div>;
}
function WorkspaceCounts({
  records,
  from,
  to,
  summaryWorkspace,
}: {
  records: FocusRecord[];
  from?: number;
  to?: number;
  summaryWorkspace?: { id: string; name: string };
}) {
  const groups = useMemo(
    () => byWorkspace(records, from, to),
    [records, from, to],
  );
  const [limit, setLimit] = useState(20);
  // Hide only a genuinely duplicate single-workspace breakdown, never merge names.
  if (groups.length === 1 && summaryWorkspace && groups[0].name === summaryWorkspace.name &&
      (groups[0].id === summaryWorkspace.id || groups[0].id === `${records[0]?.id}:${summaryWorkspace.id}`)) return null;
  return groups.length ? (
    <div className="focus-workspaces" aria-label={t("分工作区成果")}>
      {groups.slice(0, limit).map((group, index) => (
        <div className="focus-workspace-row" key={group.id}>
          <span className="focus-workspace-name">
            {index + 1}. {group.name}
          </span>{" · "}
          <small>
            {t("{0} 个文件 · 新增 {1} · 编辑 {2} · 删除 {3}", [group.files, group.added, group.edited, group.deleted])}
          </small>
        </div>
      ))}
      {groups.length > limit && (
        <Button
          variant="ghost"
          size="small"
          onClick={() => setLimit(limit + 20)}
        >
          {t("更多工作区")}
        </Button>
      )}
    </div>
  ) : null;
}
export function PomodoroPane({
  session,
  workspace,
  ordinal,
  closing = false,
}: {
  session: PomodoroSession;
  ordinal?: number;
  closing?: boolean;
  workspace?: { id: string; name: string };
}) {
  useLocale();
  const state = useSyncExternalStore(session.subscribe, session.getSnapshot);
  const [draft, setDraft] = useState<TimerSettings | null>(null);
  const [from, setFrom] = useState(""),
    [to, setTo] = useState("");
  const [page, setPage] = useState(0);
  const [filterOpen, setFilterOpen] = useState(false);
  const settings = draft ?? state.settings;
  const active = state.active;
  const duration = (active?.settings.minutes ?? settings.minutes) * 60000;
  const used = active ? elapsed(active, state.now) : 0;
  const records = useMemo(
    () => (active ? [active, ...state.records] : state.records),
    [active, state.records],
  );
  const latest = active ?? state.records[0];
  const latestRecords = useMemo(() => (latest ? [latest] : []), [latest]);
  const fromMs = from ? new Date(from).getTime() : -Infinity,
    toMs = to ? new Date(to).getTime() + 999 : Infinity;
  const rangeValid = fromMs <= toMs;
  const matching = records.filter(
    (r) => r.startedAt <= toMs && (r.endedAt ?? state.now) >= fromMs,
  );
  const pages = Math.max(1, Math.ceil(matching.length / 10)),
    currentPage = Math.min(page, pages - 1);
  function field(
    key: keyof TimerSettings,
    label: string,
    min: number,
    max: number,
  ) {
    return (
      <label className="focus-setting">
        <span>{t(label)}</span>
        <Input
          type="number"
          min={min}
          max={max}
          step={1}
          disabled={!!active}
          value={Number.isNaN(settings[key]) ? "" : settings[key]}
          onChange={(e) =>
            setDraft({
              ...settings,
              [key]: e.target.value === "" ? NaN : Number(e.target.value),
            })
          }
        />
      </label>
    );
  }
  return (
    <section inert={closing} className="focus-pane" aria-label={t("认真工作番茄钟")}>
      <div className="focus-hero">
        <span className="focus-mascot" aria-hidden="true">
          {active?.status === "paused" ? "☕️" : active ? "🧑‍💻" : "🍅"}
        </span>
        <h2>{ordinal ? t("番茄钟 {0}", [ordinal]) : t("认真工作番茄钟")}</h2>
        <span className="focus-status focus-state" data-status={active?.status} role="status">
          {t(active ? statusText[active.status] : "一段专注，一点进步")}
        </span>
        <output className="focus-clock" data-status={active?.status} aria-label={t("剩余时间")}>
          {clockText(Number.isFinite(duration) ? duration - used : 0)}
        </output>
        <Progress
          className="focus-progress"
          max={duration || 1}
          value={used}
          aria-label={t("专注进度")}
        />
        <p className="focus-scope">
          {t("工作区")}：{workspace?.name ?? t("请先打开工作区")}
        </p>
        <div className="focus-actions">
          {!active ? (
            <Button
              disabled={!state.ready || !workspace || !validSettings(settings)}
              onClick={() => {
                if (session.configure(settings)) {
                  setDraft(null);
                  session.start(workspace);
                }
              }}
            >
              <Play size={14} />
              {t("开始专注")}
            </Button>
          ) : (
            <>
              <Button
                onClick={
                  active.status === "paused" ? session.resume : session.pause
                }
              >
                {active.status === "paused" ? (
                  <Play size={14} />
                ) : (
                  <Pause size={14} />
                )}
                {t(active.status === "paused" ? "继续专注" : "暂停")}
              </Button>
              <Button variant="outline" onClick={session.stop}>
                <Square size={13} />
                {t("结束")}
              </Button>
            </>
          )}
        </div>
        {latest && (
          <>
            <p className="focus-hint">
              {t(active ? "本轮开始于 {0}" : "最近一轮开始于 {0}", [
                stamp(latest.startedAt),
              ])}
            </p>
            <h3 className="focus-results-heading">
              {t(active ? "本轮成果" : "最近一轮成果")}
            </h3>
            <Counts records={latestRecords} />
            <WorkspaceCounts records={latestRecords} summaryWorkspace={workspace} />
          </>
        )}
      </div>
      <Collapsible className="focus-settings">
        <CollapsibleTrigger asChild>
          <Button variant="ghost" className="focus-section-trigger">
            <Settings2 size={14} />
            <span>{t("计时与提醒")}</span>
            <ChevronDown size={14} className="disclosure-chevron" />
          </Button>
        </CollapsibleTrigger>
        <CollapsibleContent>
          <fieldset className="focus-settings-body">
            <legend className="sr-only">{t("计时与提醒")}</legend>
            {field("minutes", "倒计时（分钟）", 1, 180)}
            {field("reminderMinutes", "提醒间隔（分钟）", 0, 180)}
            {field("toastSeconds", "提醒停留（秒）", 1, 60)}
            <p className="focus-hint">
              {t("间隔 0 关闭定期提醒。右上角提醒不打断操作，悬停可延长显示。")}
            </p>
            {!validSettings(settings) && (
              <p role="alert" className="feedback-text" data-tone="error">
                {t(
                  "请输入整数：倒计时 1–180 分钟，间隔 0–180 分钟，停留 1–60 秒。",
                )}
              </p>
            )}
          </fieldset>
        </CollapsibleContent>
      </Collapsible>
      <Collapsible className="focus-history" defaultOpen={false}>
        <CollapsibleTrigger asChild>
          <Button variant="ghost" className="focus-section-trigger focus-history-trigger">
            <span>{t("历史专注记录")} <span className="focus-history-count">{records.length}</span></span>
            <ChevronDown size={14} className="disclosure-chevron" />
          </Button>
        </CollapsibleTrigger>
        <CollapsibleContent>
        <Collapsible
          open={filterOpen}
          onOpenChange={setFilterOpen}
          className="focus-filter"
        >
          <CollapsibleTrigger asChild>
            <Button variant="outline" className="focus-section-trigger">
              <CalendarDays size={14} />
              <span>{t("按时间筛选")}</span>
              <ChevronDown size={14} className="disclosure-chevron" />
            </Button>
          </CollapsibleTrigger>
          <CollapsibleContent className="focus-filter-body">
            <p className="focus-hint">
              {t("只筛选已记录的成果，不改变番茄钟计时。")}
            </p>
            <DateTimePicker
              label={t("范围开始")}
              value={from}
              onChange={(value) => {
                setFrom(value);
                setPage(0);
              }}
            />
            <DateTimePicker
              label={t("范围结束")}
              value={to}
              defaultTime="23:59:59"
              onChange={(value) => {
                setTo(value);
                setPage(0);
              }}
            />
          </CollapsibleContent>
        </Collapsible>
        {from || to ? (
          <div className="focus-filter-summary">
            <p>
              {t("筛选范围：{0} 至 {1}", [
                from ? from.replace("T", " ") : t("不限"),
                to ? to.replace("T", " ") : t("不限"),
              ])}
            </p>
            <Button
              variant="ghost"
              size="small"
              onClick={() => {
                setFrom("");
                setTo("");
                setPage(0);
              }}
            >
              {t("清除时间范围")}
            </Button>
          </div>
        ) : null}
        {!rangeValid ? (
          <p role="alert" className="feedback-text" data-tone="error">{t("结束时间不能早于开始时间")}</p>
        ) : (
          <>
            <div className="focus-history-totals"><Counts compact records={records} from={fromMs} to={toMs} /></div>
            {matching
              .slice(currentPage * 10, currentPage * 10 + 10)
              .map((r) => (
                <Collapsible className="focus-record" key={r.id}>
                  <CollapsibleTrigger asChild>
                    <Button variant="ghost" className="focus-record-trigger">
                      <span className="focus-record-title">
                        <span className="focus-state" data-status={r.status}>{t(statusText[r.status])}</span>
                        <ChevronDown size={14} className="disclosure-chevron" />
                      </span>
                      <span className="focus-record-meta">
                        <span className="focus-record-period">
                          <time>{stamp(r.startedAt)}</time><span aria-hidden="true"> → </span>
                          <span>{r.status === "interrupted"
                            ? t("上次保存于 {0}", [stamp(r.updatedAt)])
                            : r.endedAt ? stamp(r.endedAt) : t("进行中")}</span>
                        </span>{" · "}
                        <span className="focus-duration">{t("有效专注 {0}", [clockText(r === active ? used : r.elapsedMs)])}</span>
                      </span>
                      <span className="focus-record-workspace">{t("起始工作区：{0}", [r.workspaceName])}</span>
                      <Counts compact records={[r]} from={fromMs} to={toMs} />
                    </Button>
                  </CollapsibleTrigger>
                  <CollapsibleContent className="focus-record-detail">
                    <WorkspaceCounts records={[r]} from={fromMs} to={toMs} summaryWorkspace={{ id: r.workspaceId, name: r.workspaceName }} />
                    {r.events.filter((e) => e.kind !== "save").length > 100 && (
                      <p>{t("仅显示最近 100 次状态变化")}</p>
                    )}
                    <ol>
                      {r.events
                        .filter((e) => e.kind !== "save")
                        .slice(-100)
                        .map((e, i) => (
                          <li key={i}>
                            <time>{stamp(e.at)}</time>{" "}<span>{t(eventText[e.kind])}</span>
                          </li>
                        ))}
                    </ol>
                  </CollapsibleContent>
                </Collapsible>
              ))}
            {!matching.length && (
              <p className="focus-empty">
                {t(
                  !state.ready
                    ? "正在加载专注记录…"
                    : from || to
                      ? "此时间范围内没有专注记录"
                      : "还没有记录，开始一轮专注吧",
                )}
              </p>
            )}
            {pages > 1 && (
              <div className="focus-actions">
                <Button
                  variant="ghost"
                  size="small"
                  disabled={!currentPage}
                  onClick={() => setPage(currentPage - 1)}
                >
                  {t("上一页")}
                </Button>
                <span>
                  {currentPage + 1}/{pages}
                </span>
                <Button
                  variant="ghost"
                  size="small"
                  disabled={currentPage + 1 >= pages}
                  onClick={() => setPage(currentPage + 1)}
                >
                  {t("下一页")}
                </Button>
              </div>
            )}
          </>
        )}
        <p className="focus-hint">
          {t(
            native
              ? "桌面版保留最近 100 轮（最多 8 MiB）；关闭页面后计时继续。"
              : "浏览器演示：记录仅保留在当前页面会话。",
          )}
        </p>
        </CollapsibleContent>
      </Collapsible>
      <div className="focus-feedback">
        {state.pending && <p role="status">{t("正在保存专注记录…")}</p>}
        {state.warning && <p className="focus-warning" role="status">{t(state.warning)}</p>}
        {state.error && (
          <div className="focus-error" role="alert">
            <p>{t(state.error)}</p>
            <Button variant="outline" size="small" onClick={session.retry}>
              <RotateCcw size={13} />
              {t("重试")}
            </Button>
          </div>
        )}
      </div>
    </section>
  );
}
