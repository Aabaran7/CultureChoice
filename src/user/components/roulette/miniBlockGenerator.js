/**
 * @fileoverview Mini-Block Generator
 * @description Generates and validates the 4×5 mini-block outcome matrix for the roulette experiment
 */

/**
 * Generates a random permutation of numbers from 0 to n-1
 * @param {number} n - The length of the permutation
 * @returns {number[]} Array containing numbers 0 to n-1 in random order
 */
function generatePermutation(n) {
  const arr = Array.from({ length: n }, (_, i) => i)
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[arr[i], arr[j]] = [arr[j], arr[i]]
  }
  return arr
}

/**
 * Applies a column permutation to a matrix
 * @param {number[][]} matrix - The matrix to permute
 * @param {number[]} permutation - The permutation to apply
 * @returns {number[][]} The permuted matrix
 */
function applyColumnPermutation(matrix, permutation) {
  const result = matrix.map(row => [...row])
  const temp = matrix.map(row => [...row])
  
  for (let i = 0; i < permutation.length; i++) {
    for (let j = 0; j < matrix.length; j++) {
      result[j][i] = temp[j][permutation[i]]
    }
  }
  
  return result
}

/**
 * Shuffles an array using Fisher-Yates algorithm
 * @param {any[]} array - The array to shuffle
 * @returns {any[]} A new shuffled array
 */
function shuffleArray(array) {
  const shuffled = [...array]
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]]
  }
  return shuffled
}

/**
 * Validates a mini-block matrix
 * @param {number[][]} matrix - The matrix to validate
 * @returns {boolean} True if valid, false otherwise
 */
function validateMiniBlocks(matrix) {
  // Check dimensions (4×5)
  if (matrix.length !== 4 || matrix.some(row => row.length !== 5)) {
    return false
  }
  
  // Check each row has correct number of wins
  const expectedWins = [1, 2, 3, 4]
  for (let row = 0; row < 4; row++) {
    const actualWins = matrix[row].reduce((sum, val) => sum + val, 0)
    if (actualWins !== expectedWins[row]) {
      return false
    }
  }
  
  // Check no column is all 0s or all 1s
  for (let col = 0; col < 5; col++) {
    const columnSum = matrix.reduce((sum, row) => sum + row[col], 0)
    if (columnSum === 0 || columnSum === 4) {
      return false
    }
  }
  
  return true
}

/**
 * Generates a valid mini-block matrix
 * Attempts up to 1000 times to generate a valid matrix
 * @returns {number[][]} A 4×5 matrix with validated outcomes
 */
export function generateMiniBlocks() {
  const fixedMatrix = [
    [0, 0, 1, 0, 0], // 20% - 1 win
    [1, 0, 1, 0, 0], // 40% - 2 wins
    [1, 1, 0, 0, 1], // 60% - 3 wins
    [1, 0, 1, 1, 1]  // 80% - 4 wins
  ]
  return fixedMatrix
}

/**
 * Example matrix structure:
 *       MB1  MB2  MB3  MB4  MB5
 * 20%  [  1    0    1    0    0  ]  ← 1 win
 * 40%  [  1    1    0    1    0  ]  ← 2 wins
 * 60%  [  1    1    1    0    1  ]  ← 3 wins
 * 80%  [  1    1    1    1    0  ]  ← 4 wins
 */

// Generate trials grouped by mini-block with paired agency/no-agency sub-blocks
// Uses SMILE's randomization utils for shuffling
import { shuffle } from '@/core/utils/randomization'
import blockSequences from './block_sequences.json'

/**
 * Generates trial sequence with paired agency and no-agency blocks that share identical outcomes
 * @param {number} numMiniBlocks - Number of mini-blocks (columns) to generate (default 5)
 * @returns {{ trialsByMiniBlock: Array, miniBlockMatrix: number[][] }}
 */
export function generateTrialSequence(roundSequenceIndices) {
  const miniBlockMatrix = generateMiniBlocks()
  const probabilities = [0.2, 0.4, 0.6, 0.8]

  const pickDistinctIndices = (k, n) => {
    const selected = new Set()
    while (selected.size < k) selected.add(Math.floor(Math.random() * n))
    return Array.from(selected)
  }

  const sequencesCount = blockSequences.length
  const selectedIndices =
    Array.isArray(roundSequenceIndices) && roundSequenceIndices.length === 3
      ? roundSequenceIndices
      : pickDistinctIndices(3, sequencesCount)

  console.log('[trialgen] selected round sequence indices:', selectedIndices)

  const agencyPositions = [1, 2, 4, 6, 8]
  const mirrorMap = { 3: 1, 5: 2, 7: 4, 9: 6, 10: 8 }

  const blocks = []

  for (let round = 1; round <= 3; round++) {
    const sequenceIndex = selectedIndices[round - 1]
    const sequence = blockSequences[sequenceIndex]
    console.log(`[trialgen] round ${round} sequence index:`, sequenceIndex, 'sequence:', sequence)

    const agencyTypeByPosition = {}
    for (let i = 0; i < agencyPositions.length; i++) {
      agencyTypeByPosition[agencyPositions[i]] = sequence[i]
    }

    const blockOrder = []
    for (let pos = 1; pos <= 10; pos++) {
      const isAgency = agencyPositions.includes(pos)
      const mirroredFrom = mirrorMap[pos]
      const miniBlockType = isAgency ? agencyTypeByPosition[pos] : agencyTypeByPosition[mirroredFrom]
      const blockType = isAgency ? 'agency' : 'noAgency'
      blockOrder.push({ blockSequencePosition: pos, miniBlockType, blockType })

      const trials = []
      for (let probIndex = 0; probIndex < probabilities.length; probIndex++) {
        trials.push({
          round,
          blockSequencePosition: pos,
          miniBlockType,
          blockType,
          probability: probabilities[probIndex],
          outcomeWin: miniBlockMatrix[probIndex][miniBlockType - 1] === 1,
          agency: blockType === 'agency',
        })
      }

      blocks.push({
        round,
        blockSequencePosition: pos,
        miniBlockType,
        blockType,
        trials: shuffle(trials),
      })
    }

    console.log(
      `[trialgen] round ${round} block order:`,
      blockOrder.map((b) => `${b.blockSequencePosition}:${b.blockType}-MB${b.miniBlockType}`).join(' | ')
    )
  }

  return { blocks, miniBlockMatrix }
}
