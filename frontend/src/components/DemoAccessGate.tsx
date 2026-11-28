import { useState, type FormEvent, type ReactNode } from 'react'

import { ApiError, demoAccessEnabled, loginDemoAccess } from '../lib/api'
import './DemoAccessGate.css'

type DemoAccessGateProps = {
  children: ReactNode
}

export default function DemoAccessGate({ children }: DemoAccessGateProps) {
  const [authorized, setAuthorized] = useState(false)
  const [passphrase, setPassphrase] = useState('')
  const [error, setError] = useState('')
  const [submitting, setSubmitting] = useState(false)

  if (!demoAccessEnabled || authorized) {
    return children
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError('')
    setSubmitting(true)
    try {
      await loginDemoAccess(passphrase)
      setPassphrase('')
      setAuthorized(true)
    } catch (loginError) {
      setError(
        loginError instanceof ApiError
          ? loginError.message
          : 'Could not reach the RagKit API. Check the deployment URL and try again.',
      )
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <main className="demo-access-page">
      <section className="demo-access-card" aria-labelledby="demo-access-title">
        <div className="demo-access-mark" aria-hidden="true">R</div>
        <p className="demo-access-eyebrow">PRIVATE TEAM DEMO</p>
        <h1 id="demo-access-title">Welcome to RagKit</h1>
        <p className="demo-access-description">
          Enter the team access passphrase to open the shared demo workspace.
        </p>
        <form className="demo-access-form" onSubmit={handleSubmit}>
          <label htmlFor="demo-passphrase">Team passphrase</label>
          <input
            autoComplete="current-password"
            autoFocus
            id="demo-passphrase"
            onChange={(event) => setPassphrase(event.target.value)}
            required
            type="password"
            value={passphrase}
          />
          {error && <p className="demo-access-error" role="alert">{error}</p>}
          <button disabled={submitting || passphrase.length === 0} type="submit">
            {submitting ? 'Checking access…' : 'Enter workspace'}
          </button>
        </form>
        <p className="demo-access-note">
          Your passphrase is sent to the API over HTTPS and is not saved in this browser.
        </p>
      </section>
    </main>
  )
}
