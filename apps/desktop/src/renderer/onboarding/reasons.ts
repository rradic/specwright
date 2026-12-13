import type { Reason } from "../../shared/bridge"
import { t } from "../i18n/t"

/** The engine's reason for a recommendation or a disabled option, in words. */
export function reasonText(reason: Reason): string {
  switch (reason.kind) {
    case "githubRemote":
      return t("onboarding.reason.githubRemote", { repo: reason.repo })
    case "noGithubRemote":
      return t("onboarding.reason.noGithubRemote")
    case "originHead":
      return t("onboarding.reason.originHead", { branch: reason.branch })
    case "currentBranch":
      return t("onboarding.reason.currentBranch")
    case "noBranch":
      return t("onboarding.reason.noBranch")
    case "found":
      return t("onboarding.reason.found", { path: reason.path })
    case "createdLater":
      return t("onboarding.reason.createdLater")
    case "skeleton":
      return t("onboarding.reason.skeleton")
    case "subscription":
      return t("onboarding.reason.subscription")
    case "deviceFlow":
      return t("onboarding.reason.deviceFlow")
    case "ghInstalled":
      return t("onboarding.reason.ghInstalled")
    case "sandbox":
      return t("onboarding.reason.sandbox")
    case "noGit":
      return t("onboarding.reason.noGit")
    case "identity":
      return t("onboarding.reason.identity")
  }
}
