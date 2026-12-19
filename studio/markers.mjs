import { areaColors, areaNames } from './engine.mjs'

// HazLoc is an explicit hardware choice. Keep the physical area for
// mounting height, RF calculations and cabling, even on a mixed floor.
export const hazlocModel = 'AP-565EX'
export const hazlocColor = '#bc5000'
export const modelLabel = id => id === hazlocModel ? 'HazLoc · ' + id : id
export const isHazloc = hw => hw.model === hazlocModel
export const markerType = hw => isHazloc(hw) ? 'hazloc' : hw.area
export const markerNames = { ...areaNames, hazloc: 'HazLoc' }
export const markerColors = { ...areaColors, hazloc: hazlocColor }
export const markerColor = hw => markerColors[markerType(hw)]
export const hazlocNote = 'Verify the area classification and regional AP variant before ordering.'
