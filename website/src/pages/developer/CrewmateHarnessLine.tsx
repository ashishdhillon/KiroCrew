import { useInRouterContext } from 'react-router-dom'
import { ArrowRight } from 'lucide-react'

import { ACP_BACKEND_KAS } from '../../api/acpBackend'
import type { CrewmateHarnessReadout } from '../../api/client'
import { SettingsLink } from '../../components/SettingsLink'
import { useKasLoginStatus } from '../../hooks/useKasLogin'
import { fmtList } from '../../i18n/format'
import { i18nT } from '../../i18n/t'
import { KIRO_SIGN_IN_TARGET } from './kiroSignInLink'

/**
 * The line above the Agent Harness rows: what Crew bots run on and where it
 * comes from. A fallback (the picked harness cannot run Crew bots) is shown as a
 * warning so the person sees that Crew bots are not on the harness they chose.
 * Bots with no pin that their own settings keep on Kiro Agent (`kept_on_kas`) are
 * named apart. While some Bot runs on Kiro Agent (`bots_on_kas`) and cannot start
 * for want of a Kiro sign-in, a warning says so and links the sign-in: none the
 * gateway's next Kiro Agent start can use (`bots_need_sign_in`, the gateway's own
 * answer, false when unknown), or a stored one that lapsed. A failed status read
 * is said app-wide (`KiroSignInNotice`).
 */
export function CrewmateHarnessLine({
  readout,
  nameOf,
}: {
  readout: CrewmateHarnessReadout
  nameOf: (value: string) => string
}) {
  const inRouter = useInRouterContext()
  const harness = nameOf(readout.harness)
  const settings = nameOf(readout.settings_harness)
  const kas = nameOf(ACP_BACKEND_KAS)
  const kept = readout.kept_on_kas ?? []
  const fallback = readout.source === 'fallback'
  const text =
    readout.source === 'legacy'
      ? i18nT('pages.developer.agentBackendTab.crewmate_harness_legacy', { harness })
      : fallback
        ? i18nT('pages.developer.agentBackendTab.crewmate_harness_fallback', { harness, settings })
        : kept.length > 0
          ? i18nT('pages.developer.agentBackendTab.crewmate_harness_settings_kept', { harness, kas, bots: fmtList(kept) })
          : i18nT('pages.developer.agentBackendTab.crewmate_harness_settings', { harness })
  const botsOnKas = readout.bots_on_kas === true
  const { data: status } = useKasLoginStatus({ enabled: botsOnKas })
  // A stored sign-in that lapsed stops the Bots now; a refused renewal of a token
  // that still works stops them later, not now (`lts_sign_in._vault_rejected`).
  const lapsed = botsOnKas && status?.authenticated === true
    && (!status.usable || (status.refresh_rejected && status.expired))
  const noSignIn = readout.bots_need_sign_in === true || lapsed
  return (
    <>
      <p
        data-testid="crewmate-harness"
        data-source={readout.source}
        data-status-read={botsOnKas && status !== undefined ? 'done' : undefined}
        role={fallback ? 'alert' : undefined}
        className={`m-0 mb-3 text-[13px] leading-relaxed ${fallback ? 'text-warn' : 'text-text'}`}
      >
        {text}
      </p>
      {noSignIn && (
        <p
          data-testid="crewmate-harness-sign-in"
          role="alert"
          className="m-0 mb-3 flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px] leading-relaxed text-warn"
        >
          <span>{i18nT('pages.developer.agentBackendTab.crewmate_harness_sign_in', { kas })}</span>
          {inRouter && (
            <SettingsLink
              {...KIRO_SIGN_IN_TARGET}
              data-testid="crewmate-harness-sign-in-link"
              className="inline-flex items-center gap-1 text-accent hover:underline focus-ring-accent"
            >
              {i18nT('settings.tabs.kiroAccount.go_to')}
              <ArrowRight className="lucide-inline" aria-hidden="true" />
            </SettingsLink>
          )}
        </p>
      )}
    </>
  )
}
