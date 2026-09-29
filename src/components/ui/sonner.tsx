import { Toaster as Sonner } from "sonner";
import { CircleCheck, CircleAlert, TriangleAlert, Info, X } from "lucide-react";
import { Spinner } from "./spinner";
import { t, useLocale } from "../../lib/i18n";
export function Toaster() {
  useLocale();
  return (
    <Sonner
      position="top-center"
      style={{ width: "min(560px, calc(100vw - 32px))" }}
      containerAriaLabel={t("通知")}
      offset={52}
      visibleToasts={4}
      expand
      closeButton
      duration={6000}
      icons={{
        success: <CircleCheck size={20} className="toast-status-icon" />,
        error: <CircleAlert size={20} className="toast-status-icon" />,
        warning: <TriangleAlert size={20} className="toast-status-icon" />,
        info: <Info size={20} className="toast-status-icon" />,
        loading: <Spinner />,
        close: <X size={18} />,
      }}
      toastOptions={{
        unstyled: true,
        className: "app-toast",
        closeButtonAriaLabel: t("关闭通知"),
      }}
    />
  );
}
