import {
  GHOST_MODE_LABELS,
  POINTS_SYSTEM_LABELS,
  START_ORDER_LABELS,
  currentPlayer,
  heatClassification,
  heatComplete,
  heatDirectionLabel,
  heatFlipAt,
  heatFlips,
  heatReversed,
  heatMultiplier,
  heatTrack,
  isFinished,
  singleTrack,
  standings,
  type Competition,
  type Player,
  type RunResult,
} from '../game/competition';
import { formatTime } from '../game/timing';
import { esc, ordinal, pilot, safeColor, swatch } from './html';

/**
 * Ecrãs do modo Competição, em HTML (sem estado): a vez de cada piloto, o
 * resultado da tentativa, os resultados da manga, a classificação geral, o
 * pódio final e a pausa. Os botões levam `data-act`; o principal leva
 * `data-primary` (é o que o Enter carrega).
 */

const heatLabel = (c: Competition, heat: number) =>
  `Manga ${heat + 1}/${c.config.heats}${heatDirectionLabel(c, heat) ? ` · ${heatDirectionLabel(c, heat)}` : ''}${heatMultiplier(c, heat) > 1 ? ` · pontos ×${heatMultiplier(c, heat)}` : ''}`;
/** como se chegou à ordem de saída desta manga */
function orderNote(c: Competition, heat: number): string {
  const mode = c.config.startOrder ?? 'leaderLast';
  if (mode === 'random') return 'sorteada';
  if (heat === 0) return c.config.drawFirst ? 'sorteada' : '';
  if (mode === 'fixed') return c.config.drawFirst ? 'a sorteada na 1.ª manga' : 'sempre a mesma';
  return START_ORDER_LABELS[mode].toLowerCase();
}
/** botão que troca o modo dos fantasmas (todos → só o melhor → desligados), na vez do piloto e na pausa */
const ghostsButton = (c: Competition) =>
  `<button type="button" data-act="ghosts" title="Muda para toda a competição (G esconde e mostra durante a corrida)">Fantasmas: ${esc(GHOST_MODE_LABELS[c.config.ghosts].toLowerCase())}</button>`;
const lapsLabel = (n: number) => `${n} ${n === 1 ? 'volta' : 'voltas'}`;

/** kart de uma tentativa (competições de kart): etiqueta curta ao lado do piloto */
const KART_TAGS: Record<string, string> = { '125': '125', electric: 'Elétrico', rental: 'Aluguer' };
const kartTag = (r: RunResult | null | undefined) =>
  r?.kart && KART_TAGS[r.kart] ? ` <small class="kart-tag${r.kart === 'electric' || r.kart === 'rental' ? ' e' : ''}">${KART_TAGS[r.kart]}</small>` : '';

function timeOrDnf(r: RunResult | null | undefined): string {
  if (!r) return '<span class="muted">—</span>';
  return r.time == null ? '<span class="dnf">Desistiu</span>' : formatTime(r.time);
}

/** a vez de um piloto: quem corre, a ordem de saída da manga e os tempos de quem já correu */
export function handoverHtml(c: Competition, ghostCount: number, error?: string, kart?: string): string {
  const p = currentPlayer(c) as Player;
  const heat = c.heat;
  const cls = heatClassification(c, heat);
  const leader = cls.find((e) => e.result.time != null);
  const rows = c.order
    .map((id, i) => {
      const pl = c.config.players[id];
      const r = c.results[heat][id];
      const pos = cls.find((e) => e.player.id === id)?.position;
      const state = r ? 'done' : i === c.turn ? 'next' : '';
      return `<tr class="${state}">
        <td class="num">${i + 1}</td>
        <td>${pilot(pl)}${kartTag(r)}</td>
        <td class="t">${i === c.turn ? '<span class="badge">a correr</span>' : timeOrDnf(r)}</td>
        <td class="num">${pos != null ? ordinal(pos) : ''}</td>
      </tr>`;
    })
    .join('');
  const ghosts =
    c.config.ghosts === 'off'
      ? 'Fantasmas desligados'
      : ghostCount
        ? `Fantasmas: ${GHOST_MODE_LABELS[c.config.ghosts].toLowerCase()} (${ghostCount})`
        : 'Ainda sem fantasmas';
  return `
    <header class="screen-head">
      <p class="eyebrow">${heatLabel(c, heat)} · ${lapsLabel(c.config.laps)} · ${esc(heatTrack(c, heat).name)}</p>
    </header>
    <div class="turn" style="--c:${safeColor(p.color)}">
      ${swatch(p.color, 'big')}
      <div><small>Vez de</small><strong>${esc(p.name)}</strong></div>
      ${
        kart
          ? `<div class="kart-pick" role="group" aria-label="Kart desta manga"><small>Kart</small>${(['125', 'electric', 'rental'] as const)
              .map((k) => `<button type="button" data-act="kart" data-kart="${k}" aria-pressed="${k === kart}" class="${k === kart ? 'on' : ''}">${k === '125' ? 'Kart 125' : k === 'electric' ? 'Kart elétrico' : 'Aluguer'}</button>`)
              .join('')}</div>`
          : ''
      }
    </div>
    ${heat > 0 && c.turn === 0 && heatTrack(c, heat).id !== heatTrack(c, heat - 1).id ? `<p class="dir-warn">Pista nova nesta manga: ${esc(heatTrack(c, heat).name)}</p>` : ''}
    ${heatMultiplier(c, heat) > 1 ? `<p class="dir-warn">Esta manga vale pontos a dobrar (×${heatMultiplier(c, heat)})</p>` : ''}
    ${
      heatFlips(c, heat)
        ? `<p class="dir-warn">⇄ Inversão a meio: ${heatReversed(c, heat) ? 'começa no sentido invertido' : 'começa no sentido normal'}; depois da volta ${heatFlipAt(c, heat)} dás meia-volta logo a seguir à meta e acabas no sentido ${heatReversed(c, heat) ? 'normal' : 'invertido'} (o cronómetro não pára)</p>`
        : heatReversed(c, heat)
          ? '<p class="dir-warn">← Sentido invertido: a volta faz-se ao contrário, com a meta no mesmo sítio</p>'
          : ''
    }
    <p class="target">${
      leader
        ? `Tempo a bater: <strong>${formatTime(leader.result.time)}</strong> · ${esc(leader.player.name)}`
        : heat === 0 && c.turn === 0
          ? 'Primeira tentativa da competição: ninguém correu ainda'
          : 'Ainda não há tempo a bater nesta manga'
    }</p>
    <table class="tbl">
      <thead><tr><th class="num">#</th><th>Ordem de saída${orderNote(c, heat) ? ` <small class="muted">· ${esc(orderNote(c, heat))}</small>` : ''}</th><th class="t">Tempo</th><th class="num">Lugar</th></tr></thead>
      <tbody>${rows}</tbody>
    </table>
    <p class="sub">Partida parada com contagem · conta o tempo total das ${lapsLabel(c.config.laps)} · ${ghosts}</p>
    ${error ? `<p class="error">${esc(error)}</p>` : ''}
    <div class="buttons row">
      <button type="button" data-act="menu">Menu principal</button>
      ${ghostsButton(c)}
      <button type="button" class="primary" data-act="run" data-primary>Correr</button>
    </div>
    <p class="hint"><kbd>Enter</kbd> para correr, <kbd>Esc</kbd> ou <kbd>P</kbd> para pausa</p>`;
}

/** resultados de uma manga: lugar, tempo total, melhor volta, pontos */
export function heatTableHtml(c: Competition, heat: number, highlight?: number): string {
  const cls = heatClassification(c, heat);
  const laps = cls.map((e) => e.result.bestLap).filter((t): t is number => t != null);
  const fastest = laps.length ? Math.min(...laps) : null;
  const rows = cls
    .map(
      (e) => `<tr class="${e.player.id === highlight ? 'me' : ''}">
        <td class="num">${e.result.time == null ? '—' : ordinal(e.position)}</td>
        <td>${pilot(e.player)}${kartTag(e.result)}</td>
        <td class="t">${timeOrDnf(e.result)}</td>
        <td class="t${e.result.bestLap != null && e.result.bestLap === fastest ? ' best' : ''}">${formatTime(e.result.bestLap)}</td>
        <td class="num pts">${e.points}</td>
      </tr>`,
    )
    .join('');
  return `<table class="tbl${c.config.players.length > 5 ? ' dense' : ''}">
    <thead><tr><th class="num">Pos</th><th>Piloto</th><th class="t">Tempo total</th><th class="t">Melhor volta</th><th class="num">Pontos</th></tr></thead>
    <tbody>${rows}</tbody>
  </table>`;
}

/** classificação geral; `full` junta vitórias e melhor volta (ecrã final) */
export function standingsTableHtml(c: Competition, opts: { highlight?: number; full?: boolean } = {}): string {
  const heats = c.config.heats;
  const table = standings(c);
  const heatCell = (s: (typeof table)[number], h: number) => {
    const r = c.results[h]?.[s.player.id];
    if (!r) return '<td class="num h muted">—</td>';
    if (r.time == null) return '<td class="num h dnf" title="Desistiu">D</td>';
    const pos = s.positions[h] as number;
    return `<td class="num h${pos === 1 ? ' win' : ''}">${pos}</td>`;
  };
  const rows = table
    .map(
      (s) => `<tr class="${s.player.id === opts.highlight ? 'me' : ''}">
        <td class="num">${ordinal(s.position)}</td>
        <td>${pilot(s.player)}</td>
        <td class="num pts">${s.points}</td>
        ${opts.full ? `<td class="num">${s.wins}</td><td class="t">${formatTime(s.bestLap)}</td>` : ''}
        ${Array.from({ length: heats }, (_, h) => heatCell(s, h)).join('')}
      </tr>`,
    )
    .join('');
  const heatHeads = Array.from({ length: heats }, (_, h) => `<th class="num h" title="Lugar na manga ${h + 1}">M${h + 1}</th>`).join('');
  return `<table class="tbl${c.config.players.length > 5 ? ' dense' : ''}">
    <thead><tr><th class="num">Pos</th><th>Piloto</th><th class="num">Pontos</th>${
      opts.full ? '<th class="num" title="Vitórias em mangas">Vit.</th><th class="t">Melhor volta</th>' : ''
    }${heatHeads}</tr></thead>
    <tbody>${rows}</tbody>
  </table>`;
}

/** resultado da tentativa que acabou e, se a manga ficou completa, os resultados e a geral */
export function resultHtml(c: Competition, heat: number, player: Player, result: RunResult): string {
  const complete = heatComplete(c, heat);
  const entry = heatClassification(c, heat).find((e) => e.player.id === player.id);
  const ran = c.results[heat].filter((r) => r != null).length;
  const chips = result.laps
    .map((t, i) => `<span class="chip${t === result.bestLap ? ' best' : ''}"><small>V${i + 1}</small>${formatTime(t)}</span>`)
    .join('');
  const place = entry
    ? result.time == null
      ? '0 pontos nesta manga'
      : complete
        ? `${ordinal(entry.position)} lugar na manga · ${entry.points} ${entry.points === 1 ? 'ponto' : 'pontos'}`
        : `${ordinal(entry.position)} lugar provisório (${ran} de ${c.config.players.length} já correram)`
    : '';
  const next = currentPlayer(c);
  const primary = isFinished(c)
    ? 'Ver classificação final'
    : complete
      ? `Próxima manga · ${esc(next?.name ?? '')}`
      : `Próximo piloto · ${esc(next?.name ?? '')}`;
  return `
    <header class="screen-head">
      <p class="eyebrow">${heatLabel(c, heat)} · ${esc(heatTrack(c, heat).name)}</p>
    </header>
    <div class="attempt${complete ? ' compact' : ''}" style="--c:${safeColor(player.color)}">
      <div class="who">${swatch(player.color, 'big')}<strong>${esc(player.name)}</strong>${kartTag(result)}</div>
      <div class="big-time${result.time == null ? ' dnf' : ''}">${result.time == null ? 'Desistiu' : formatTime(result.time)}</div>
      ${chips ? `<div class="chips">${chips}</div>` : ''}
      <p class="sub">${result.bestLap != null ? `Melhor volta ${formatTime(result.bestLap)} · ` : ''}${place}</p>
    </div>
    ${
      complete
        ? `<h3>Resultados da manga ${heat + 1}</h3>${heatTableHtml(c, heat, player.id)}
           <h3>Classificação geral</h3>${standingsTableHtml(c, { highlight: player.id })}`
        : ''
    }
    <div class="buttons row">
      <button type="button" data-act="menu">Menu principal</button>
      <button type="button" class="primary" data-act="next" data-primary>${primary}</button>
    </div>`;
}

/** classificação final com pódio */
export function finalHtml(c: Competition): string {
  const table = standings(c);
  // ordem do pódio: 2.º, 1.º, 3.º
  const podium = [table[1], table[0], table[2]]
    .map((s, i) => {
      if (!s) return '<div class="step empty"></div>';
      const place = ['second', 'first', 'third'][i];
      return `<div class="step ${place}" style="--c:${safeColor(s.player.color)}">
        <div class="who">${swatch(s.player.color, 'big')}<strong>${esc(s.player.name)}</strong><small>${s.points} ${s.points === 1 ? 'ponto' : 'pontos'}</small></div>
        <div class="block">${s.position}</div>
      </div>`;
    })
    .join('');
  return `
    <header class="screen-head">
      <p class="eyebrow">${singleTrack(c) ? esc(c.config.trackName) : `${new Set(c.config.heatTracks?.map((t) => t.id)).size} pistas`} · ${c.config.heats} ${c.config.heats === 1 ? 'manga' : 'mangas'} de ${lapsLabel(c.config.laps)} · pontos ${esc(POINTS_SYSTEM_LABELS[c.config.points ?? 'rc'])}</p>
      <h2>Classificação final</h2>
    </header>
    <div class="podium">${podium}</div>
    ${standingsTableHtml(c, { full: true })}
    <div class="buttons row">
      <button type="button" data-act="menu">Menu principal</button>
      <button type="button" class="primary" data-act="new" data-primary>Nova competição</button>
    </div>`;
}

/** pausa a meio de uma tentativa */
export function pauseHtml(c: Competition): string {
  const p = currentPlayer(c);
  return `
    <header class="screen-head">
      <p class="eyebrow">Pausa · ${heatLabel(c, c.heat)}</p>
      <h2 class="pilot-title">${p ? `${swatch(p.color, 'big')}${esc(p.name)}` : ''}</h2>
    </header>
    <div class="buttons">
      <button type="button" class="primary" data-act="resume" data-primary>Continuar</button>
      <button type="button" data-act="restart">Reiniciar manga</button>
      ${ghostsButton(c)}
      <button type="button" data-act="abort">Desistir desta manga</button>
      <button type="button" data-act="exit">Sair para o menu</button>
    </div>
    <p class="hint">Reiniciar volta à grelha e a tentativa começa do zero. Desistir conta como desistência (0 pontos). Sair não grava esta tentativa: a competição fica guardada para continuar mais tarde.</p>`;
}
