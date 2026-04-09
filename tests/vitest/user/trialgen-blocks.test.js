import { describe, it, expect } from 'vitest'

import { generateTrialSequence } from '@/user/components/roulette/miniBlockGenerator.js'

describe('trial generation (blocks)', () => {
  it('logs selected indices, sequences, and block order', () => {
    const { blocks, miniBlockMatrix } = generateTrialSequence([0, 1, 2])
    expect(miniBlockMatrix).toHaveLength(4)
    expect(miniBlockMatrix[0]).toHaveLength(5)
    expect(blocks).toHaveLength(30)
    expect(blocks[0].trials).toHaveLength(4)
  })
})

