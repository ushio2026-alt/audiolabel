import { useEffect, useState } from "react";
import { AudioLines } from "lucide-react";
import { Button } from "../../components/ui/button";
import { Spinner } from "../../components/ui/spinner";
import { readAppInfo, type AppInfo } from "../../lib/app-info";
import { t } from "../../lib/i18n";

export function AboutAudioLabel() {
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
      </dl>
    </div>
  );
}
