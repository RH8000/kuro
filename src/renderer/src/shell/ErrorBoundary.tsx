import { Component, type ReactNode } from 'react'
import { navigation } from '@/lib/navigation'
import { Button } from '@/ui/Button'
import { ErrorState } from '@/ui/Feedback'

/** Keeps a fault in one screen from taking the whole window down. */
export class ErrorBoundary extends Component<{ children: ReactNode }, { error: unknown }> {
  override state = { error: null as unknown }

  static getDerivedStateFromError(error: unknown) {
    return { error }
  }

  override render() {
    if (this.state.error === null) return this.props.children
    return (
      <div className="pt-20">
        <ErrorState error={this.state.error} onRetry={() => this.setState({ error: null })} className="pb-2" />
        <div className="text-center">
          <Button variant="ghost" onClick={() => navigation.replace({ page: 'home' })}>
            Go to Home
          </Button>
        </div>
      </div>
    )
  }
}
