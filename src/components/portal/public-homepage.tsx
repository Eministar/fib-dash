import Image from 'next/image'
import Link from 'next/link'
import { PublicPageTitle, PublicShell } from '@/components/portal/public-shell'

const START_ITEMS = [
  { href: '/besucherportal/bewerbung', title: 'Bewerbung und Bearbeitungsstand', description: 'Reichen Sie Ihre Bewerbung ein oder rufen Sie den aktuellen Stand ab.' },
  { href: '/besucherportal/presse', title: 'Pressemitteilungen', description: 'Lesen Sie die offiziellen Mitteilungen des Bureaus.' },
  { href: '/aushang', title: 'Schwarzes Brett', description: 'Öffentliche Schreiben, Bekanntmachungen und Listen.' },
]

const FIB_UNITS = [
  { name: 'Detective Division', description: 'Führt komplexe Ermittlungen, wertet Spuren aus und verbindet einzelne Hinweise zu belastbaren Fällen.' },
  { name: 'Special Response Unit', description: 'Unterstützt andere Einheiten bei besonders gefährlichen und dynamischen Einsatzlagen.' },
  { name: 'Air Support', description: 'Ergänzt Einsätze mit Lagebildern, Suchflügen und koordinierter Unterstützung aus der Luft.' },
  { name: 'Academy & Human Resources', description: 'Bereitet neue Agents auf den Dienst vor und begleitet Personalentwicklung und Ausbildung.' },
]

const FIB_LEADERS = [
  { name: 'Liv Harmon' },
  { name: 'Jack Silver' },
  { name: 'Ruben Hoffmann' },
  { name: 'Emin Perez', current: true },
]

const FIB_HISTORY = [
  {
    date: '12. März 2018',
    dateTime: '2018-03-12',
    title: 'Ein Bureau für Fälle ohne Grenzen',
    description: 'Nach mehreren Ermittlungen, deren Spuren über einzelne Zuständigkeiten hinausführten, rief Innenministerin Mara Voss das Federal Investigation Bureau ins Leben. Sie stellte die erste Ermittlungsgruppe zusammen und gilt in der Nerowood-Chronik als Gründerin des FIB.',
  },
  {
    date: '2019',
    dateTime: null,
    title: 'Aus einer Gruppe wird eine Behörde',
    description: 'Mit einer gemeinsamen Ermittlungsordnung wurden Beweissicherung, Zusammenarbeit und die Verantwortung gegenüber den Bürgern festgeschrieben. Spezialistinnen und Spezialisten aus Ermittlung, Einsatz und Ausbildung rückten enger zusammen.',
  },
  {
    date: 'Heute',
    dateTime: null,
    title: 'Ermitteln. Schützen. Aufklären.',
    description: 'Das FIB arbeitet dort, wo Zusammenhänge unklar sind und sorgfältige Ermittlungsarbeit gefragt ist. Jede Akte beginnt mit einer Frage – und verdient eine Antwort, die sich auf Beweise stützt.',
  },
]

export function PublicHomepage() {
  return <PublicShell active="start">
    <section>
      <PublicPageTitle title="Willkommen in Nerowood" description="Federal Investigation Bureau · Öffentlichkeit, Informationen und Kontakt" />
      <div className="public-retro-intro">
        <div>
          <p>Hinter jeder Akte stehen Menschen. Das Federal Investigation Bureau ermittelt für die Sicherheit Nerowoods, schützt die Integrität von Beweisen und bringt Klarheit in Fälle, die mehr als eine Perspektive verlangen.</p>
          <p>Hier finden Bürgerinnen und Bürger öffentliche Mitteilungen, Informationen über unsere Arbeit und den direkten Weg zu einer Bewerbung beim Bureau.</p>
          <div className="public-retro-actions">
            <Link href="/besucherportal/bewerbung" className="public-retro-button">Beim FIB bewerben</Link>
            <Link href="/besucherportal/presse" className="public-retro-button">Mitteilungen lesen</Link>
          </div>
        </div>
        <figure>
          <Image src="/home/banner.png" alt="FIB-Ermittlungsteam im nächtlichen Nerowood" width={224} height={125} />
          <figcaption>Einsatzbild des Federal Investigation Bureau</figcaption>
        </figure>
      </div>

      <h2 className="public-retro-band">Öffentliche Dienste</h2>
      <ul className="public-retro-list">
        {START_ITEMS.map(item => <li key={item.href}>
          <Link href={item.href}>{item.title}</Link>
          <p>{item.description}</p>
        </li>)}
      </ul>

      <section className="public-retro-section" aria-labelledby="fib-auftrag">
        <h2 id="fib-auftrag" className="public-retro-band">Unser Auftrag</h2>
        <div className="public-retro-box">
          <p>Das FIB übernimmt Ermittlungen, wenn ein Fall besondere Sorgfalt, spezialisierte Kenntnisse oder die Zusammenarbeit mehrerer Stellen verlangt. Wir sichern Spuren, prüfen Aussagen und dokumentieren jeden Schritt nachvollziehbar.</p>
          <p>Unsere Arbeit lebt vom Vertrauen der Menschen in Nerowood. Rechtmäßigkeit, Verhältnismäßigkeit und ein respektvoller Umgang mit Bürgerinnen und Bürgern gehören deshalb zu jedem Einsatz.</p>
        </div>
      </section>

      <section className="public-retro-section" aria-labelledby="fib-einheiten">
        <h2 id="fib-einheiten" className="public-retro-band">Einheiten des Bureaus</h2>
        <ul className="public-retro-list">
          {FIB_UNITS.map(unit => <li key={unit.name}>
            <strong>{unit.name}</strong>
            <p>{unit.description}</p>
          </li>)}
        </ul>
      </section>

      <section className="public-retro-section" aria-labelledby="fib-leitung">
        <h2 id="fib-leitung" className="public-retro-band">Leitungsregister</h2>
        <ul className="public-retro-leadership">
          {FIB_LEADERS.map(leader => <li key={leader.name}>
            <strong>{leader.name}</strong>
            {leader.current && <span>Aktuelle Leitung</span>}
          </li>)}
        </ul>
      </section>

      <section className="public-retro-section" aria-labelledby="fib-geschichte">
        <h2 id="fib-geschichte" className="public-retro-band">Aus dem Archiv: die Gründung des FIB</h2>
        <div className="public-retro-box">
          <p className="public-retro-meta">IN-CHARACTER-CHRONIK · FIKTIVE NEROWOOD-RP-WELT</p>
          <p>Die folgenden Angaben gehören zur gemeinsamen Roleplay-Welt von Nerowood und sind keine reale Behördengeschichte.</p>
          <dl className="public-retro-facts">
            <div><dt>Gegründet</dt><dd>12. März 2018</dd></div>
            <div><dt>Gründerin</dt><dd>Innenministerin Mara Voss</dd></div>
          </dl>
          <p>Voss wollte eine Behörde schaffen, die nicht an den Grenzen eines einzelnen Zuständigkeitsbereichs haltmacht. Aus ihrer ersten Ermittlungsgruppe entwickelte sich ein Bureau, das Beweise, Fachwissen und Verantwortung unter einem Dach zusammenführt.</p>
        </div>
        <ol className="public-retro-history">
          {FIB_HISTORY.map(event => <li key={event.title}>
            {event.dateTime ? <time dateTime={event.dateTime}>{event.date}</time> : <span className="public-retro-history-date">{event.date}</span>}
            <div><h3>{event.title}</h3><p>{event.description}</p></div>
          </li>)}
        </ol>
      </section>
    </section>
  </PublicShell>
}