import { BadgeCheck, Compass, Globe } from 'lucide-react'
import { PUBLISHERS } from '@shared/publishers'
import { SectionTitle } from '@/components/Row'
import { visitWebsite } from '@/lib/actions'
import { navigation } from '@/lib/navigation'
import { useSources } from '@/lib/query'
import { Button } from '@/ui/Button'
import { LinkSwitch } from './LinkSwitch'

/** Publishers whose websites open inside Kuro, because nobody else may give their famous series away. */
export function Publishers() {
  const { data: sources = [] } = useSources()
  const known = sources.some((source) => source.enabled && source.capabilities.includes('official'))
  return (
    <section>
      <SectionTitle title="From the publishers" ja="公式" subtitle="Free chapters of famous series on the publishers’ own websites, which open inside Kuro with their adverts and cookies" />
      <div className="grid gap-4 xl:grid-cols-2">
        {PUBLISHERS.map(({ id, name, company, home, offer, terms }) => (
          <article key={id} className="flex flex-col rounded-card border border-line bg-surface p-5">
            <header className="flex items-start gap-4">
              <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-accent/14 text-accent-text">
                <BadgeCheck size={20} />
              </span>
              <div className="min-w-0 flex-1">
                <h3 className="font-semibold">{name}</h3>
                <p className="mt-0.5 text-[0.8125rem] text-muted">By {company}</p>
              </div>
              <LinkSwitch id={id} name={name} />
            </header>
            <p className="mt-4 flex-1 text-[0.8125rem] leading-relaxed text-muted">
              {offer}
              {terms && <span className="mt-2 block text-xs text-faint">{terms}</span>}
            </p>
            <footer className="mt-5 flex flex-wrap gap-2 border-t border-line pt-4">
              <Button size="sm" variant="primary" icon={Globe} onClick={() => visitWebsite(home)}>
                Open website
              </Button>
              {known && (
                <Button size="sm" icon={Compass} onClick={() => navigation.go({ page: 'discover', publisher: id })}>
                  Its series in Kuro
                </Button>
              )}
            </footer>
          </article>
        ))}
      </div>
    </section>
  )
}
