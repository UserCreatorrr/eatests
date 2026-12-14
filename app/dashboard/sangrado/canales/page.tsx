'use client'
import { useCallback, useEffect, useState } from 'react'
import { Badge, Btn, Empty, Input, Loading, Note, Page, Panel, SearchBox, Table, Td, Tr } from '@/components/ui'
import { api, errorMessage } from '@/lib/api'
import { tk, ff } from '@/lib/design'
import { eur, pct } from '@/lib/format'

type Channel = { id: number; name: string; commission_pct: number }
type Cell = { channelId: number; ownPrice: number | null; packagingCost: number | null; price: number | null; inherited: boolean; commission: number | null; net: number | null; cost: number; margin: number | null; foodCostPct: number | null }
type Dish = { id: number; name: string; category: string | null; salePrice: number | null; costPerPortion: number; incomplete: number; channels: Cell[] }

const fcTone = (p: number | null): 'ok' | 'warn' | 'crit' | 'neutral' => p == null ? 'neutral' : p < 33 ? 'ok' : p < 40 ? 'warn' : 'crit'
const numOrNull = (v: string) => (v.trim() === '' ? null : Number(v.replace(',', '.')))

export default function CanalesPage() {
  const [channels, setChannels] = useState<Channel[]>([])
  const [dishes, setDishes] = useState<Dish[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [search, setSearch] = useState('')
  const [newCh, setNewCh] = useState({ name: '', commission: '' })
  const [edit, setEdit] = useState<Dish | null>(null)
  const [draft, setDraft] = useState<Record<number, { price: string; pack: string }>>({})
  const [saving, setSaving] = useState(false)

  const load = useCallback(async () => {
    try { const m = await api.get('/api/channels/matrix'); setChannels(m.channels); setDishes(m.dishes) } catch (e) { setError(errorMessage(e)) }
    setLoading(false)
  }, [])
  useEffect(() => { load() }, [load])

  async function saveChannel(c: Channel, patch: { name?: string; commissionPct?: number }) {
    setError('')
    try { await api.patch(`/api/channels/${c.id}`, patch); await load() } catch (e) { setError(errorMessage(e)) }
  }
  async function addChannel() {
    setError('')
    try { await api.post('/api/channels', { name: newCh.name, commissionPct: Number(newCh.commission.replace(',', '.')) || 0 }); setNewCh({ name: '', commission: '' }); await load() } catch (e) { setError(errorMessage(e)) }
  }
  async function delChannel(c: Channel) {
    if (!confirm(`¿Quitar el canal "${c.name}"? Se borran los precios que tenga puestos.`)) return
    try { await api.del(`/api/channels/${c.id}`); await load() } catch (e) { setError(errorMessage(e)) }
  }
  function openEdit(d: Dish) {
    setEdit(d)
    setDraft(Object.fromEntries(d.channels.map(c => [c.channelId, { price: c.ownPrice != null ? String(c.ownPrice) : '', pack: c.packagingCost != null ? String(c.packagingCost) : '' }])))
  }
  async function saveDish() {
    if (!edit) return
    setSaving(true); setError('')
    try {
      for (const c of edit.channels) {
        const v = draft[c.channelId]; if (!v) continue
        const price = numOrNull(v.price), pack = numOrNull(v.pack)
        if (price === c.ownPrice && pack === c.packagingCost) continue
        await api.put(`/api/recipes/${edit.id}/channels`, { channelId: c.channelId, price, packagingCost: pack })
      }
      setEdit(null); await load()
    } catch (e) { setError(errorMessage(e)) }
    setSaving(false)
  }

  const q = search.toLowerCase()
  const visible = dishes.filter(d => !q || d.name.toLowerCase().includes(q) || (d.category ?? '').toLowerCase().includes(q))

  return (
    <Page back={{ href: '/dashboard/sangrado', label: 'Escandallos' }} eyebrow="Food cost · Por canal" title="Precio y food cost por canal"
      subtitle="Cada canal descuenta su comisión. El food cost se calcula sobre lo que de verdad cobras, con el envase sumado al coste."
      actions={<SearchBox value={search} onChange={setSearch} placeholder="Buscar plato…" />}>
      {error && <Note tone="crit">{error}</Note>}

      <Panel title="Canales">
        <div style={{ padding: 16, display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'flex-end' }}>
          {channels.map(c => (
            <div key={c.id} style={{ border: `1px solid ${tk.iron20}`, borderRadius: 10, padding: 10, display: 'grid', gap: 6, minWidth: 170 }}>
              <Input defaultValue={c.name} onBlur={e => e.target.value.trim() && e.target.value !== c.name && saveChannel(c, { name: e.target.value.trim() })} style={{ fontWeight: 600 }} />
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <span style={lab}>Comisión</span>
                <Input type="number" step="0.5" min={0} max={99} defaultValue={c.commission_pct} onBlur={e => Number(e.target.value) !== c.commission_pct && saveChannel(c, { commissionPct: Number(e.target.value) || 0 })} style={{ width: 70, textAlign: 'right' }} />
                <span style={lab}>%</span>
                <button onClick={() => delChannel(c)} title="Quitar canal" style={{ marginLeft: 'auto', border: 'none', background: 'none', cursor: 'pointer', color: tk.terra, fontSize: 16 }}>×</button>
              </div>
            </div>
          ))}
          <div style={{ border: `1px dashed ${tk.iron20}`, borderRadius: 10, padding: 10, display: 'grid', gap: 6, minWidth: 170 }}>
            <Input placeholder="Nuevo canal (ej. Glovo)" value={newCh.name} onChange={e => setNewCh(n => ({ ...n, name: e.target.value }))} />
            <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
              <Input type="number" step="0.5" placeholder="% comisión" value={newCh.commission} onChange={e => setNewCh(n => ({ ...n, commission: e.target.value }))} style={{ width: 100 }} />
              <Btn small onClick={addChannel} disabled={!newCh.name.trim()}>AÑADIR</Btn>
            </div>
          </div>
        </div>
      </Panel>

      <Panel>
        {loading ? <Loading /> : visible.length === 0 ? <Empty>{dishes.length ? 'Sin resultados.' : 'Todavía no hay platos. Crea o importa recetas primero.'}</Empty> : (
          <div style={{ overflowX: 'auto' }}>
            <Table head={['Plato', 'Coste / ración', ...channels.map(c => `${c.name}${c.commission_pct ? ` (−${c.commission_pct}%)` : ''}`), '']} right={[1]}>
              {visible.map(d => (
                <Tr key={d.id}>
                  <Td><div style={{ fontFamily: ff.display, fontWeight: 600, fontSize: 13 }}>{d.name}</div>{d.category && <div style={{ fontSize: 10, color: tk.iron40 }}>{d.category}</div>}</Td>
                  <Td right>{eur(d.costPerPortion)}{d.incomplete > 0 && <span title={`${d.incomplete} línea(s) sin coste`} style={{ color: tk.clay, marginLeft: 4 }}>⚠</span>}</Td>
                  {d.channels.map(c => (
                    <Td key={c.channelId} style={{ minWidth: 130 }}>
                      {c.price == null ? <span style={{ color: tk.iron40, fontSize: 11 }}>sin precio</span> : (
                        <div style={{ display: 'grid', gap: 2 }}>
                          <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                            <strong>{eur(c.price)}</strong>
                            <Badge tone={fcTone(c.foodCostPct)}>{c.foodCostPct != null ? pct(c.foodCostPct) : '-'}</Badge>
                          </div>
                          <div style={{ fontSize: 10, color: tk.iron60 }}>cobras {eur(c.net)} · margen {eur(c.margin)}</div>
                          {c.inherited && <div style={{ fontSize: 9.5, color: tk.iron40 }}>PVP general</div>}
                        </div>
                      )}
                    </Td>
                  ))}
                  <Td right><Btn small kind="ghost" onClick={() => openEdit(d)}>PRECIOS</Btn></Td>
                </Tr>
              ))}
            </Table>
          </div>
        )}
      </Panel>

      {edit && (
        <div onClick={() => setEdit(null)} style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.35)', zIndex: 200, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}>
          <div onClick={e => e.stopPropagation()} style={{ background: tk.paper, borderRadius: 12, padding: 22, width: 'min(560px, 100%)', maxHeight: '90vh', overflowY: 'auto' }}>
            <h2 style={{ fontFamily: ff.display, fontWeight: 700, fontSize: 18, margin: '0 0 4px' }}>{edit.name}</h2>
            <p style={{ fontFamily: ff.mono, fontSize: 11.5, color: tk.iron60, margin: '0 0 16px' }}>Coste por ración {eur(edit.costPerPortion)} · PVP general {edit.salePrice != null ? eur(edit.salePrice) : 'sin poner'}. Deja el precio vacío para usar el PVP general.</p>
            <div style={{ display: 'grid', gap: 10 }}>
              {channels.map(c => {
                const v = draft[c.id] ?? { price: '', pack: '' }
                const set = (k: 'price' | 'pack', val: string) => setDraft(d => ({ ...d, [c.id]: { ...v, [k]: val } }))
                return (
                  <div key={c.id} style={{ display: 'grid', gridTemplateColumns: 'minmax(110px, 1fr) 1fr 1fr', gap: 10, alignItems: 'end' }}>
                    <div style={{ fontFamily: ff.mono, fontSize: 12.5, fontWeight: 600, paddingBottom: 8 }}>{c.name}{c.commission_pct ? <span style={{ color: tk.iron40, fontWeight: 400 }}> · −{c.commission_pct}%</span> : null}</div>
                    <div><div style={lab}>Precio (€)</div><Input type="number" step="0.01" min={0} placeholder={edit.salePrice != null ? String(edit.salePrice) : '-'} value={v.price} onChange={e => set('price', e.target.value)} /></div>
                    <div><div style={lab}>Envase (€)</div><Input type="number" step="0.01" min={0} placeholder="0" value={v.pack} onChange={e => set('pack', e.target.value)} /></div>
                  </div>
                )
              })}
            </div>
            <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end', marginTop: 20 }}>
              <Btn kind="ghost" onClick={() => setEdit(null)}>CANCELAR</Btn>
              <Btn onClick={saveDish} disabled={saving}>{saving ? 'GUARDANDO…' : 'GUARDAR'}</Btn>
            </div>
          </div>
        </div>
      )}
    </Page>
  )
}
const lab: React.CSSProperties = { fontFamily: ff.mono, fontSize: 9.5, letterSpacing: '0.1em', color: tk.iron40, textTransform: 'uppercase', marginBottom: 3 }
