import { credits } from '../content'
import { useT } from '../i18n'
import type { Picture, Quote } from '../schema/battle'

const credit = new Map(credits.assets.map((a) => [a.file, a]))
const src = (p: Picture) => import.meta.env.BASE_URL + p.file

/** A photograph or historical picture with its caption, author and licence (which the CC licences ask for). */
export function Figure({ p }: { p: Picture }) {
  const { l } = useT()
  const c = credit.get(`app/public/${p.file}`)
  return (
    <figure className="exhibit">
      <img src={src(p)} alt={l(p.caption)} loading="lazy" />
      <figcaption>
        {l(p.caption)}
        {c && (
          <a href={c.source} target="_blank" rel="noreferrer">
            {l(c.holder)} · {c.license}
          </a>
        )}
      </figcaption>
    </figure>
  )
}

/** The source's own words; in English, our translation first and the original under it. */
export function QuoteBlock({ q }: { q: Quote }) {
  const { l, lang } = useT()
  return (
    <blockquote className="exhibit-quote">
      {lang === 'en' && <p>{q.en}</p>}
      <p lang="zh-Hant" className={lang === 'en' ? 'orig' : ''}>
        「{q.text}」
      </p>
      <cite>
        <a href={q.url} target="_blank" rel="noreferrer">
          {l(q.ref)}
        </a>
      </cite>
    </blockquote>
  )
}

export function Portrait({ p, name }: { p: Picture; name: string }) {
  const { t, l } = useT()
  const c = credit.get(`app/public/${p.file}`)
  return (
    <figure className="portrait" title={l(p.caption)}>
      <img src={src(p)} alt={`${name} (${l(p.caption)})`} loading="lazy" />
      <figcaption>
        {p.kind === 'ai' || !c ? (
          t('aiImagined')
        ) : (
          <a href={c.source} target="_blank" rel="noreferrer">
            {t('oldPicture')}
          </a>
        )}
      </figcaption>
    </figure>
  )
}
