// Drawings, project files and RF/cable calculations retain their existing SI units.
// Convert only when a distance crosses the user interface or report boundary.
export const metrePerFoot = 0.3048
export const toFeet = (metres) => metres / metrePerFoot
export const inFeet = (metres, precision = 2) => Number(toFeet(metres).toFixed(precision))
export const fromFeet = (feet) => feet * metrePerFoot
export const squareFeet = (squareMetres) => squareMetres / metrePerFoot ** 2
export const ft = (metres) => (Number.isFinite(metres) ? toFeet(metres).toFixed(1) + ' ft' : '—')
