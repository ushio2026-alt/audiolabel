import { useEffect, useState } from "react";
import { AudioLines } from "lucide-react";
import { Button } from "../../components/ui/button";
import { Spinner } from "../../components/ui/spinner";
import { readAppInfo, type AppInfo } from "../../lib/app-info";
import type { Boot } from "../../lib/contracts";
import { getLocale, t } from "../../lib/i18n";

export function AboutAudioLabel({ platform = "browser", architecture, debugBuild }: Pick<Boot, "platform" | "architecture" | "debugBuild">) {
  const platformName = { browser: t("浏览器演示"), macos: "macOS", windows: "Windows", linux: "Linux" }[platform];
  const debug = debugBuild ?? import.meta.env.DEV;
  const [info, setInfo] = useState<AppInfo | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    void readAppInfo().then(
      (value) => { if (active) setInfo(value); },
      () => { if (active) setFailed(true); },
    );
    return () => { active = false; };
  }, [attempt]);

  if (failed) return (
    <div className="settings-about-status">
      <p role="alert" className="feedback-text" data-tone="error">{t("无法读取应用信息")}</p>
      <Button variant="outline" onClick={() => { setFailed(false); setAttempt((value) => value + 1); }}>
        {t("重试")}
      </Button>
    </div>
  );
  if (!info) return (
    <p role="status" className="settings-about-status"><Spinner />{t("正在读取应用信息…")}</p>
  );
  return (
    <div className="settings-about">
      <div className="settings-about-heading">
        <AudioLines size={32} aria-hidden="true" />
        <div>
          <strong className="settings-about-name">{info.name}</strong>
          <p className="setting-hint">{t("音频标注工作台")}</p>
        </div>
      </div>
      <dl className="settings-about-details">
        <dt>{t("版本")}</dt><dd>{info.version}</dd>
        <dt>{t("运行平台")}</dt><dd>{platformName}{architecture && ` · ${architecture}`}</dd>
        <dt>{t("构建模式")}</dt><dd>{t(debug ? "开发构建" : "发布构建")}</dd>
        <dt>{t("前端构建时间")}</dt><dd><time dateTime={__BUILD_TIME__}>{new Intl.DateTimeFormat(getLocale(), { year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23", timeZoneName: "shortOffset" }).format(new Date(__BUILD_TIME__))}</time></dd>
        <dt>{t("源码修订")}</dt><dd>{__BUILD_REVISION__ || t("未知")}</dd>
      </dl>
    </div>
  );
}
