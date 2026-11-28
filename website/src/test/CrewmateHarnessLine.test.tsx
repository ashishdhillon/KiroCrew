/**
 * The Agent Harness line names the Bots with no pin that their own settings keep
 * on Kiro Agent (`kept_on_kas`), and while some Bot runs on Kiro Agent
 * (`bots_on_kas`) and cannot start for want of a Kiro sign-in, says so and links
 * the sign-in: the gateway says its next Kiro Agent start lacks one
 * (`bots_need_sign_in`), or the stored sign-in lapsed.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, screen, waitFor } from '@testing-library/react'
import { renderWithProviders } from './helpers'
import { CrewmateHarnessLine } from '../pages/developer/CrewmateHarnessLine'
import { KIRO_SIGN_IN_PATH } from '../pages/developer/kiroSignInLink'
import { KAS_LOGIN_STATUS_KEY } from '../hooks/useKasLogin'
import { acpBackendName } from '../api/acpBackend'
import { api, type CrewmateHarnessReadout, type KasLoginStatus } from '../api/client'

vi.mock('../api/client', async importOriginal => {
  const mod = await importOriginal<typeof import('../api/client')>()
  return { ...mod, api: { ...mod.api, kasLoginStatus: vi.fn() } }
})

const kasLoginStatus = vi.mocked(api.kasLoginStatus)
const SIGNED_IN: KasLoginStatus = {
  authenticated: true, provider: 'Google', identity: 'social', transport: 'device',
  expires_at: '2099-01-01T00:00:00Z', expired: false, has_refresh_token: true, refresh_rejected: false, usable: true,
}
const SIGNED_OUT: KasLoginStatus = { ...SIGNED_IN, authenticated: false, provider: '', identity: '', expires_at: null }
const ON_CLAUDE: CrewmateHarnessReadout = { harness: 'claude', source: 'settings', settings_harness: 'claude' }
const KEPT: CrewmateHarnessReadout = { ...ON_CLAUDE, kept_on_kas: ['atlas'], bots_on_kas: true, bots_need_sign_in: false }
const nameOf = (id: string) => acpBackendName({ id })

afterEach(() => {
  cleanup()
  kasLoginStatus.mockReset()
})

describe('CrewmateHarnessLine', () => {
  it('names the Bots their own settings keep on Kiro Agent', () => {
    kasLoginStatus.mockResolvedValue(SIGNED_IN)
    renderWithProviders(
      <CrewmateHarnessLine readout={{ ...KEPT, kept_on_kas: ['atlas', 'nova'] }} nameOf={nameOf} />,
    )
    expect(screen.getByTestId('crewmate-harness').textContent).toBe(
      "Bots use Claude Code too, except atlas and nova: their own settings keep them on Kiro Agent. To give one bot a different agent, change it in that bot's settings.",
    )
  })

  it.each([
    ['the gateway says a Kiro Agent start has no sign-in to use', SIGNED_OUT, true],
    ['a stored one expired', { ...SIGNED_IN, expired: true, usable: false }, false],
    ['its renewal was refused and its token expired', { ...SIGNED_IN, refresh_rejected: true, expired: true }, false],
  ])('says Bots on Kiro Agent cannot start with no usable Kiro sign-in (%s)', async (_case, status, needSignIn) => {
    kasLoginStatus.mockResolvedValue(status)
    renderWithProviders(<CrewmateHarnessLine readout={{ ...KEPT, bots_need_sign_in: needSignIn }} nameOf={nameOf} />)
    const warning = await screen.findByTestId('crewmate-harness-sign-in')
    expect(warning.getAttribute('role')).toBe('alert')
    expect(warning).toHaveTextContent("Bots that use Kiro Agent can't start until you sign in to Kiro.")
    expect(screen.getByRole('link', { name: 'Go to Kiro account' })).toHaveAttribute('href', KIRO_SIGN_IN_PATH)
  })

  it.each([
    // kiro-cli's login, a workload identity, or a start the gateway cannot work out.
    ['the gateway says a Kiro Agent start has a sign-in, or cannot tell', SIGNED_OUT],
    ['a refused renewal left a token that still works', { ...SIGNED_IN, refresh_rejected: true }],
  ])('says nothing while %s', async (_case, status) => {
    kasLoginStatus.mockResolvedValue(status)
    renderWithProviders(<CrewmateHarnessLine readout={KEPT} nameOf={nameOf} />)
    // The warning would render in the same pass as the status read.
    await waitFor(() => expect(screen.getByTestId('crewmate-harness').dataset.statusRead).toBe('done'))
    expect(screen.queryByTestId('crewmate-harness-sign-in')).toBeNull()
  })

  it('reads no sign-in while no Bot runs on Kiro Agent', () => {
    kasLoginStatus.mockResolvedValue(SIGNED_OUT)
    const { queryClient } = renderWithProviders(
      <CrewmateHarnessLine readout={{ ...ON_CLAUDE, kept_on_kas: [], bots_on_kas: false, bots_need_sign_in: false }} nameOf={nameOf} />,
    )
    expect(screen.getByTestId('crewmate-harness')).toHaveTextContent('Bots use Claude Code too.')
    expect(queryClient.getQueryState(KAS_LOGIN_STATUS_KEY)?.fetchStatus ?? 'idle').toBe('idle')
    expect(kasLoginStatus).not.toHaveBeenCalled()
    expect(screen.queryByTestId('crewmate-harness-sign-in')).toBeNull()
  })
})
