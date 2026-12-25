import { ArrowDownToLine, RefreshCw } from "lucide-react";
import { useMemo, useSyncExternalStore } from "react";
import { Button } from "../../components/ui/button";
import { Dialog, Select } from "../../components/ui/controls";
import { Progress } from "../../components/ui/progress";
import { Spinner } from "../../components/ui/spinner";
import { getLocale, t } from "../../lib/i18n";
import type { UpdateSession } from "./update-session";

const errors: Record<string, string> = {
  private: "无法访问私有发行版。请安装 GitHub CLI 并用有仓库权限的账号登录，或切换更新源。",
  invalidSource: "请填写不含凭据、查询参数或片段的 HTTPS 更新清单地址。",
  network: "无法连接更新源，请检查网络或切换更新源。",
  missing: "找不到更新文件，请检查更新源。",
  invalidRelease: "更新清单无效，请切换更新源。",
  unsupported: "此版本没有适合当前平台的安装包。",
  tooLarge: "更新文件超出大小限制。",
  rateLimit: "更新源暂时限制访问，请稍后重试。",
  changed: "可用版本已变化，请重新检查更新。",
  install: "安装失败，请检查磁盘空间和应用目录权限后重试。",
  signature: "安装包签名或版本不匹配，已停止安装。",
  skip: "未能保存跳过记录，请重试。",
  development: "当前为开发或非安装构建，仅可查看更新。",
  unsigned: "此版本未提供签名更新包，请从 GitHub Releases 手动安装。",
  browser: "请在 AudioLabel 桌面应用中检查更新。",
};

// Release notes are untrusted text. Keep the selected language and omit download
// tables, commit links and HTML rather than rendering remote markup in a WebView.
export function releaseLines(notes: string, english: boolean) {
  const [zh, en] = notes.split(/<details>/i, 2);
  const section = english && en ? en.split(/<\/details>/i, 1)[0] : zh;
  return section
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith("<") && !line.startsWith("|"))
    .slice(0, 160)
    .map((line) =>
      line
        .replace(/\[\x60[\da-f]{7,40}\x60\]\([^)]+\)/gi, "")
        .replace(/\[([^\[\]]+)\]\([^)\[]+\)/g, "$1")
        .replace(/\*\*|\x60/g, "")
        .trim(),
    );
}

export function UpdateDialog({
  session,
  customUrl,
  configure,
  blocked,
  saveSkip,
}: {
  session: UpdateSession;
  customUrl: string;
  configure: () => void;
  blocked: boolean;
  saveSkip: (version: string) => Promise<boolean>;
}) {
  const state = useSyncExternalStore(session.subscribe, session.getSnapshot);
  const english = getLocale() === "en";
  const lines = useMemo(
    () => releaseLines(state.release?.notes ?? "", english),
    [state.release?.notes, english],
  );
  if (!state.open) return null;
  const { phase, source, release, progress } = state;
  const installing = phase === "installing";
  const busy = installing || phase === "skipping";
  const message = state.error || release?.unavailable;
  const retry = () => void session.check(source);
  return (
    <Dialog
      open
      onClose={session.later}
      busy={busy}
      className="update-dialog"
      frosted
      title={release ? t("发现新版本 {0}", [`v${release.version}`]) : t("软件更新")}
      description={t("当前版本 {0}", [`AudioLabel v${__APP_VERSION__}`])}
      footer={
        <>
          {release && (
            <Button
              variant="ghost"
              className="update-skip"
              disabled={busy}
              onClick={() => void session.skip(saveSkip)}
            >
              {t("跳过此版本")}
            </Button>
          )}
          <Button variant="outline" disabled={busy} onClick={session.later}>
            {release ? t("稍后") : t("关闭")}
          </Button>
          {release && state.error !== "changed" ? (
            <Button
              disabled={busy || !!release.unavailable || blocked}
              onClick={() => void session.install(blocked)}
            >
              {installing ? <Spinner /> : <ArrowDownToLine size={16} />}
              {t("安装并重启")}
            </Button>
          ) : (
            phase !== "checking" &&
            state.error !== "browser" && (
              <Button onClick={retry}>
                <RefreshCw size={15} />
                {t("重新检查")}
              </Button>
            )
          )}
        </>
      }
    >
      <div className="update-source">
        <span>{t("更新源")}</span>
        <Select
          disabled={busy}
          label={t("更新源")}
          value={source === null ? "github" : "custom"}
          options={[
            { value: "github", label: "GitHub Releases" },
            { value: "custom", label: customUrl ? t("自定义") : t("设置自定义源…") },
          ]}
          onChange={(value) => {
            if (value === "custom" && !customUrl) {
              session.later();
              configure();
            } else void session.check(value === "github" ? null : customUrl);
          }}
        />
      </div>
      {source && <p className="update-url">{source}</p>}
      {phase === "checking" && (
        <p role="status" className="update-status">
          <Spinner />
          {t("正在检查更新…")}
        </p>
      )}
      {phase === "current" && <p role="status">{t("当前已是最新版本。")}</p>}
      {release && (
        <section className="update-notes" aria-label={t("更新内容")} tabIndex={0}>
          {lines.length ? (
            lines.map((line, index) =>
              line.startsWith("#") ? (
                <h3 key={index}>{line.replace(/^#+\s*/, "")}</h3>
              ) : (
                <p key={index}>{line.replace(/^[-*] /, "• ")}</p>
              ),
            )
          ) : (
            <p>{t("此版本未提供更新说明。")}</p>
          )}
        </section>
      )}
      {message && (
        <p role="alert" className="feedback-text" data-tone="error">
          {t(errors[message] ?? errors.network)}
        </p>
      )}
      {release && blocked && !busy && (
        <p role="status">{t("请先完成当前操作并保存或放弃编辑，再安装更新。")}</p>
      )}
      {installing && (
        <div role="status">
          <p className="update-status">
            <Spinner />
            {progress === 100 ? t("正在验证并安装…") : t("正在下载更新…")}
            {progress !== undefined && progress < 100 && ` ${progress}%`}
          </p>
          <Progress aria-label={t("下载进度")} value={progress ?? null} />
        </div>
      )}
    </Dialog>
  );
}
