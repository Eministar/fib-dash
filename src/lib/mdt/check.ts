import { compactPlate, type DirectoryPerson, type MdtVehicle, type MdtWarrant } from './mdt'

export type OwnVehicle = {
  plate: string | null
  model: string | null
  stolen: boolean
  wanted: boolean
  ownerPersonId: string | null
  ownerPerson: { firstName: string; lastName: string } | null
}
export type CheckVehicle = { plate: string | null; model: string | null; wanted: boolean; reason: string | null; stolen: boolean; owner: string | null }

const plateKey = (plate: string | null) => (plate ?? '').trim().toLowerCase()

/** Fahrzeuge aus MDT und eigenen Akten; steht dasselbe Kennzeichen in beiden, zählt jede Warnung. */
function mergeVehicles(mdt: MdtVehicle[], own: OwnVehicle[]): CheckVehicle[] {
  const ownByPlate = new Map(own.filter((vehicle) => vehicle.plate).map((vehicle) => [plateKey(vehicle.plate), vehicle]))
  const known = new Set(mdt.map((vehicle) => plateKey(vehicle.plate)))
  return [
    ...mdt.map((vehicle) => {
      const record = ownByPlate.get(plateKey(vehicle.plate))
      return {
        plate: vehicle.plate,
        model: vehicle.model_label ?? vehicle.model ?? record?.model ?? null,
        wanted: Boolean(vehicle.wanted?.active || record?.wanted),
        reason: vehicle.wanted?.active ? vehicle.wanted.reason : null,
        stolen: record?.stolen ?? false,
        owner: vehicle.owner?.name ?? null,
      }
    }),
    ...own.filter((vehicle) => !vehicle.plate || !known.has(plateKey(vehicle.plate))).map((vehicle) => ({
      plate: vehicle.plate, model: vehicle.model, wanted: vehicle.wanted, reason: null, stolen: vehicle.stolen,
      owner: vehicle.ownerPerson ? `${vehicle.ownerPerson.firstName} ${vehicle.ownerPerson.lastName}`.trim() : null,
    })),
  ]
}

/** Fahndungs-Check: zu jeder gefundenen Person Haftbefehle und Fahrzeuge, dazu Kennzeichen-Treffer ohne gefundenen Halter. */
export function buildCheck(input: { query: string; persons: DirectoryPerson[]; warrants: MdtWarrant[]; vehicles: MdtVehicle[]; own: OwnVehicle[] }) {
  const shown = new Set<string>()
  const persons = input.persons.map((person) => {
    const vehicles = mergeVehicles(
      input.vehicles.filter((vehicle) => person.identifier && vehicle.owner?.identifier === person.identifier),
      input.own.filter((vehicle) => person.personId && vehicle.ownerPersonId === person.personId),
    )
    for (const vehicle of vehicles) shown.add(plateKey(vehicle.plate))
    return {
      ...person,
      vehicles,
      warrants: input.warrants
        .filter((warrant) => warrant.active && person.identifier && warrant.person?.identifier === person.identifier)
        .map(({ id, type, description, created_at }) => ({ id, type, description, createdAt: created_at })),
    }
  })
  const query = compactPlate(input.query)
  const matches = (vehicle: { plate: string | null }) => {
    const plate = compactPlate(vehicle.plate ?? '')
    return !shown.has(plateKey(vehicle.plate)) && plate !== '' && (plate === query || (query.length >= 3 && plate.includes(query)))
  }
  return { persons, vehicles: mergeVehicles(input.vehicles.filter(matches), input.own.filter(matches)).slice(0, 10) }
}
