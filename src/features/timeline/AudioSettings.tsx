import { Separator } from "../../components/ui/separator";
import { useRef, useState, useImperativeHandle, type Ref } from "react";
import * as Menu from "@radix-ui/react-dropdown-menu";
import { AudioLines, ChevronRight, Check, RefreshCw, Info } from "lucide-react";
import { IconButton } from "../../components/ui/controls";
import { client, errorText, native } from "../../lib/desktop";
import type { AudioDevices } from "../../lib/contracts";
import { useNotice } from "../notifications/notifications";
import { t } from "../../lib/i18n";
export type AudioSettingsHandle = { open: () => void; rescan: () => void };
export function AudioSettings({ ref, onPreferences }: { ref?: Ref<AudioSettingsHandle>; onPreferences: () => void }) {
  const [open, setOpen] = useState(false);
  const [devices, setDevices] = useState<AudioDevices>({
    devices: [],
    selected: null,
  });
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const busy = useRef(false);
  useNotice(error, "error", "audio-devices");
  const run = async (action: () => Promise<void>) => {
    if (busy.current) return;
    busy.current = true;
    setPending(true);
    setError("");
    try {
      await action();
    } catch (e) {
      setError(errorText(e));
    } finally {
      busy.current = false;
      setPending(false);
    }
  };
  const scan = (rescan: boolean) =>
    void run(async () => setDevices(await client.audioDevices(rescan)));
  const select = (id: string | null) =>
    void run(async () => {
      await client.selectAudioDevice(id);
      setDevices((v) => ({ ...v, selected: id }));
    });
  useImperativeHandle(ref, () => ({
    open: () => {
      setOpen(true);
      scan(false);
    },
    rescan: () => scan(true),
  }));
  return (
    <Menu.Root
      open={open}
      onOpenChange={(open) => {
        setOpen(open);
        if (open) scan(false);
      }}
    >
      <Menu.Trigger asChild>
        <IconButton label={t("音频设置")}>
          <AudioLines size={17} />
        </IconButton>
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Content className="menu-content" sideOffset={5}>
          <Menu.Item className="menu-item" onSelect={onPreferences}>
            <AudioLines size={14} />{t("音频内存与波形设置…")}
          </Menu.Item>
          <Menu.Separator asChild><Separator /></Menu.Separator>
          <Menu.Sub>
            <Menu.SubTrigger
              className="menu-item"
              disabled={pending || !native}
            >
              {t("播放设备")}
              <ChevronRight className="menu-chevron" size={14} />
            </Menu.SubTrigger>
            <Menu.Portal>
              <Menu.SubContent
                className="menu-content device-menu"
                sideOffset={4}
              >
                <Menu.RadioGroup
                  value={devices.selected ?? "default"}
                  onValueChange={(id) => select(id === "default" ? null : id)}
                >
                  {[
                    { id: "default", name: t("系统默认设备") },
                    ...devices.devices,
                  ].map((device) => (
                    <Menu.RadioItem
                      key={device.id}
                      value={device.id}
                      className="menu-item menu-item-check"
                    >
                      <Menu.ItemIndicator className="menu-check">
                        <Check size={14} />
                      </Menu.ItemIndicator>
                      {device.name}
                    </Menu.RadioItem>
                  ))}
                </Menu.RadioGroup>
              </Menu.SubContent>
            </Menu.Portal>
          </Menu.Sub>
          <Menu.Separator asChild>
            <Separator />
          </Menu.Separator>
          <Menu.Item
            className="menu-item"
            disabled={pending || !native}
            onSelect={(e) => {
              e.preventDefault();
              scan(true);
            }}
          >
            <RefreshCw size={14} />
            {pending ? t("扫描中…") : t("重新扫描音频设备")}
          </Menu.Item>
          <Menu.Separator asChild>
            <Separator />
          </Menu.Separator>
          <Menu.Label className="menu-hint">
            <Info size={14} aria-hidden="true" />
            <span>
              {native
                ? t("切换设备将停止当前试听")
                : t("浏览器演示不支持音频设备选择")}
            </span>
          </Menu.Label>
        </Menu.Content>
      </Menu.Portal>
    </Menu.Root>
  );
}
