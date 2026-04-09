<script setup>
/**
 * @fileoverview Roulette Wheel Psychological Research Experiment
 * @description Main experiment orchestrator for studying decision-making, agency, and satisfaction
 * Adapted from Figma prototype to work with SMILE framework
 */

import { ref, computed, onMounted, onUnmounted, watch } from 'vue'
import useViewAPI from '@/core/composables/useViewAPI'
import { Button } from '@/uikit/components/ui/button'
import { Switch } from '@/uikit/components/ui/switch'
// Custom progress bar implementation
import { ConstrainedPage } from '@/uikit/layouts'
import RouletteWheel from './RouletteWheel.vue'
import RatingScale from './RatingScale.vue'
import { generateTrialSequence } from './miniBlockGenerator.js'

const props = defineProps({
  // mode === 'practice' runs a short, practice-only version (1 mini-block)
  // and can be used between instructions and the main task.
  mode: {
    type: String,
    default: 'main',
  },
})

const api = useViewAPI()

// Experiment phases
const phases = {
  INSTRUCTIONS: 'instructions',
  BLOCK_CUE: 'blockCue',
  CHOICE: 'choice',
  APPROVAL: 'approval',
  CONFIDENCE: 'confidence',
  SPIN: 'spin',
  AGENCY_SATISFACTION: 'agencySatisfaction',
  NO_AGENCY_SATISFACTION: 'noAgencySatisfaction',
  CONTROL_QUESTION: 'controlQuestion',
  ITI: 'iti',
  COMPLETE: 'complete'
}

// Trial interface
const createTrial = (trialNumber, probability, miniBlock, outcomeWin, agency) => ({
  trialNumber,
  probability,
  miniBlock,
  outcomeWin,
  agency
})

// Config
const IS_PRACTICE = props.mode === 'practice'
const CONFIG = { numMiniBlocks: IS_PRACTICE ? 1 : 5 }
const ACK_TIME_LIMIT_MS = 4000 // time limit to acknowledge computer choice in non-agency trials
const WIN_POINTS = 50

// State management (block-structured)
const phase = ref(phases.INSTRUCTIONS)
const animationsEnabled = ref(true)
const wheelSize = ref(128)
const isWheelSpinning = computed(() => animationsEnabled.value && !spinComplete.value)
const containerEl = ref(null)
const currentBlockIndex = ref(0) // 0..(blocks.length-1)
const currentTrialInBlock = ref(0) // 0..3
const selectedWheel = ref(null)
const computerSelectedWheel = ref(null)
const confidenceRating = ref(null)
const agencySatisfaction = ref(null)
const noAgencySatisfaction = ref(null)
const controlRating = ref(null) // 0 = no control, 50 = neutral, 100 = complete control
const isApproved = ref(null)
const results = ref([])
const spinComplete = ref(false)
const totalBlocks = ref(0)
const ackTimeoutId = ref(null)
// For non-agency trials: true if participant clicked the pulsing wheel in time, false if timeout
const computerChoiceAcknowledged = ref(false)

const previousOverflow = { html: '', body: '' }
// Which cue to show on BLOCK_CUE: 'agency' | 'noAgency'
const blockCueType = ref('agency')
// Points
const totalPoints = ref(0)
const trialPoints = ref(0)
// Tutorial step used only in practice mode
// 0: before first agency choice
// 1: before first agency confidence
// 10: before first non-agency computer-choice screen
// 12: non-engagement note on first non-agency confidence screen
const tutorialStep = ref(IS_PRACTICE ? 0 : -1)

// Computed properties
const totalTrials = computed(() => (api.persist.blocks?.length ?? 0) * 4)
const currentBlock = computed(() => api.persist.blocks?.[currentBlockIndex.value])
const currentSubBlock = computed(() => currentBlock.value?.blockType)
const lastLoggedBlockIndex = ref(-1)

// Reaction times
const selectionPhaseStartedAt = ref(null)
const confidencePhaseStartedAt = ref(null)
const satisfactionPhaseStartedAt = ref(null)
const controlPhaseStartedAt = ref(null)

const selectionRT = ref(null)
const confidenceRT = ref(null)
const satisfactionRT = ref(null)
const controlRT = ref(null)

const getMiniBlockWinCategory = (miniBlockType) => {
  if (miniBlockType === 2 || miniBlockType === 4) return 'low'
  if (miniBlockType === 5) return 'medium'
  if (miniBlockType === 1 || miniBlockType === 3) return 'high'
  return null
}

const logBlockStart = () => {
  const block = currentBlock.value
  if (!block) return
  if (currentBlockIndex.value === lastLoggedBlockIndex.value) return
  lastLoggedBlockIndex.value = currentBlockIndex.value

  // blockSequencePosition is 1..10 within each round; block number is 1..30 overall
  const blockNumber = currentBlockIndex.value + 1
  console.log(
    '[SpinningWheel][block-start]',
    `block=${blockNumber}/30`,
    `round=${block.round}`,
    `pos=${block.blockSequencePosition}`,
    `blockType=${block.blockType}`,
    `miniBlockType=${block.miniBlockType}`,
  )
}
const currentTrialData = computed(() => {
  const block = currentBlock.value
  return block?.trials?.[currentTrialInBlock.value]
})
const completedTrialsCount = computed(() => currentBlockIndex.value * 4 + currentTrialInBlock.value)
const progress = computed(() => ((completedTrialsCount.value + 1) / totalTrials.value) * 100)
const isComplete = computed(() => currentBlockIndex.value >= (api.persist.blocks?.length ?? 0))

const isAgencyTutorialTrial = computed(() =>
  IS_PRACTICE &&
  currentBlockIndex.value === 0 &&
  currentBlock.value?.blockType === 'agency' &&
  currentTrialInBlock.value === 0,
)

const isNonAgencyTutorialTrial = computed(() =>
  IS_PRACTICE &&
  currentBlockIndex.value === 2 &&
  currentBlock.value?.blockType === 'noAgency' &&
  currentTrialInBlock.value === 0,
)

const displayTotalPoints = computed(() => totalPoints.value + (spinComplete.value ? trialPoints.value : 0))

// Per-trial wheel layout:
// We render wheels at triangle corners, but the task logic uses "logical" wheel IDs 0..2.
// wheelCornerIds maps triangle corner slots -> logical wheel IDs for the current trial.
// This mapping is randomized on every trial, independent of the triangle orientation.
const wheelCornerIds = ref([0, 1, 2])

const absoluteTrialNumber = computed(() => {
  // Trial numbering starts at 1 for the first trial of the task.
  return completedTrialsCount.value + 1
})

// Post-block question order counterbalancing:
// After each 4-trial post-block, we ask BOTH:
// - "Happy with your lottery outcome?" (satisfaction)
// - "How much control did you feel..." (control)
// We alternate order each 4-trial block so it flips every time.
//
// Even index  -> happy first, control second
// Odd index   -> control first, happy second
const postBlockIndex = computed(() => {
  return currentBlockIndex.value
})
const isHappyFirstForCurrentPostBlock = computed(() => postBlockIndex.value % 2 === 0)

// Alternates each trial: trial 1 = point-up, trial 2 = point-down, etc.
const isPointUp = computed(() => absoluteTrialNumber.value % 2 === 1)

// Pyramid geometry:
// - point-up: one wheel at the top center, two wheels at the bottom corners
// - point-down: two wheels at the top corners, one wheel at the bottom center
const pyramidCornerOffsetPx = computed(() => wheelSize.value * 0.75)
const pyramidWidthPx = computed(() => wheelSize.value + 2 * pyramidCornerOffsetPx.value)
// Make the vertical separation large enough to visually form a pyramid.
// - top wheels at `top: 0`
// - base wheels at `top: pyramidBottomY`
// With `pyramidHeightPx = 2 * wheelSize`, the base starts at `top = wheelSize`.
const pyramidHeightPx = computed(() => wheelSize.value * 2)
const pyramidBottomY = computed(() => pyramidHeightPx.value - wheelSize.value)

const shuffleWheelCornerIds = () => {
  const ids = [0, 1, 2]
  // Fisher-Yates
  for (let i = ids.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[ids[i], ids[j]] = [ids[j], ids[i]]
  }
  wheelCornerIds.value = ids
}

// Initialize experiment
const initializeExperiment = () => {
  const { blocks, miniBlockMatrix } = generateTrialSequence()
  const effectiveBlocks = IS_PRACTICE ? blocks.slice(0, 3) : blocks
  // Persist so it survives reloads and is accessible globally if needed
  api.persist.blocks = effectiveBlocks
  api.persist.miniBlockMatrix = miniBlockMatrix
  totalBlocks.value = effectiveBlocks.length
  api.log.log('Roulette Experiment initialized with', effectiveBlocks.length, 'blocks')
  api.log.log('Mini-blocks matrix:', miniBlockMatrix)
}

// Phase transition functions
const startExperiment = () => {
  currentBlockIndex.value = 0
  currentTrialInBlock.value = 0
  blockCueType.value = currentBlock.value?.blockType || 'agency'
  phase.value = phases.BLOCK_CUE
  api.log.log('Experiment started - block cue (you decide)')
}

watch(
  () => phase.value,
  (nextPhase) => {
    if (nextPhase === phases.BLOCK_CUE) logBlockStart()
    if (nextPhase === phases.CHOICE || nextPhase === phases.APPROVAL) selectionPhaseStartedAt.value = Date.now()
    if (nextPhase === phases.CONFIDENCE) confidencePhaseStartedAt.value = Date.now()
    if (nextPhase === phases.AGENCY_SATISFACTION || nextPhase === phases.NO_AGENCY_SATISFACTION)
      satisfactionPhaseStartedAt.value = Date.now()
    if (nextPhase === phases.CONTROL_QUESTION) controlPhaseStartedAt.value = Date.now()
  },
)

const startNonAgencyComputerChoice = () => {
  // Computer selects a wheel; participant only confirms this choice.
  shuffleWheelCornerIds()
  computerSelectedWheel.value = Math.floor(Math.random() * 3)
  selectedWheel.value = computerSelectedWheel.value
  isApproved.value = false
  computerChoiceAcknowledged.value = false
  phase.value = phases.APPROVAL
  api.log.log('Non-agency block - computer selected wheel:', computerSelectedWheel.value)

  const skipTimeoutForFirstPracticeNonAgency =
    IS_PRACTICE && isNonAgencyTutorialTrial.value && currentTrialInBlock.value === 0

  if (skipTimeoutForFirstPracticeNonAgency) {
    // Show tutorial overlay; no timeout so participants can read.
    tutorialStep.value = 10
  } else {
    // Start acknowledgment time limit
    if (ackTimeoutId.value) {
      clearTimeout(ackTimeoutId.value)
    }
    ackTimeoutId.value = setTimeout(() => {
      ackTimeoutId.value = null
      api.log.warn('Non-agency trial - acknowledgment timeout, auto-advancing to confidence')
      phase.value = phases.CONFIDENCE
    }, ACK_TIME_LIMIT_MS)
  }
}

const proceedFromBlockCue = () => {
  if (currentBlock.value.blockType === 'agency') {
    shuffleWheelCornerIds()
    phase.value = phases.CHOICE
    api.log.log('Block cue acknowledged - agency Trial', completedTrialsCount.value + 1)
  } else {
    startNonAgencyComputerChoice()
  }
}

const handleWheelChoice = (wheelIndex) => {
  // In non-agency blocks, the computer decides; ignore participant clicks here.
  if (currentBlock.value.blockType === 'noAgency') {
    return
  }

  selectionRT.value = selectionPhaseStartedAt.value ? Date.now() - selectionPhaseStartedAt.value : null
  selectedWheel.value = wheelIndex
  api.log.log('Wheel selected:', wheelIndex)

  // For agency trials, immediately move on to the confidence rating
  // without an explicit "confirm choice" or approval screen. The
  // participant sees the selection highlight and then the next screen.
  if (currentBlock.value.blockType === 'agency') {
    isApproved.value = true
    phase.value = phases.CONFIDENCE
    api.log.log('Agency trial - skipping approval screen, moving to confidence')
    return
  }
}

const proceedToApproval = () => {
  if (selectedWheel.value === null) return
}

const proceedToConfidence = () => {
  phase.value = phases.CONFIDENCE
  api.log.log('Confidence rating phase')
}

const handleComputerChoiceConfirm = (wheelIndex) => {
  // Only accept clicks on the computer-selected wheel
  if (wheelIndex !== computerSelectedWheel.value) {
    return
  }

  selectionRT.value = selectionPhaseStartedAt.value ? Date.now() - selectionPhaseStartedAt.value : null
  isApproved.value = false
  computerChoiceAcknowledged.value = true
  api.log.log('Non-agency trial - participant confirmed computer choice:', wheelIndex)
  if (ackTimeoutId.value) {
    clearTimeout(ackTimeoutId.value)
    ackTimeoutId.value = null
  }
  if (IS_PRACTICE && isNonAgencyTutorialTrial.value && currentTrialInBlock.value === 0) {
    // Show non-engagement note on the following confidence screen
    tutorialStep.value = 12
  }
  phase.value = phases.CONFIDENCE
}

const handleConfidenceRating = (rating) => {
  confidenceRating.value = rating
  api.log.log('Confidence rating:', rating)
}

const proceedToSpin = () => {
  if (confidenceRating.value === null) return
  
  confidenceRT.value = confidencePhaseStartedAt.value ? Date.now() - confidencePhaseStartedAt.value : null
  phase.value = phases.SPIN
  spinComplete.value = false
  // Points are determined by the pre-generated outcome (not by the animation),
  // so compute them immediately to avoid any timing/transition edge cases.
  trialPoints.value = currentTrialData.value.outcomeWin ? WIN_POINTS : 0
  api.log.log('Spin phase - Outcome:', currentTrialData.value.outcomeWin)

  // If animations are disabled, immediately mark spin complete
  if (!animationsEnabled.value) {
    spinComplete.value = true
  }
}

const advanceAfterPostBlockQuestions = () => {
  currentBlockIndex.value++
  currentTrialInBlock.value = 0
  agencySatisfaction.value = null
  noAgencySatisfaction.value = null
  controlRating.value = null
  satisfactionRT.value = null
  controlRT.value = null

  if (currentBlockIndex.value >= (api.persist.blocks?.length ?? 0)) {
    if (IS_PRACTICE) {
      finish()
      return
    }
    phase.value = phases.COMPLETE
    return
  }

  blockCueType.value = currentBlock.value.blockType
  phase.value = phases.BLOCK_CUE
}

const handleSpinComplete = () => {
  spinComplete.value = true
  api.log.log('Spin completed')
}

const completeCurrentTrial = () => {
  // Apply points for this trial
  totalPoints.value += trialPoints.value

  const triangleOrientation = isPointUp.value ? 'pointUp' : 'pointDown'
  const selectedSlot = wheelCornerIds.value.indexOf(selectedWheel.value)
  const wheelPosition =
    triangleOrientation === 'pointUp'
      ? selectedSlot === 0
        ? 'top'
        : selectedSlot === 1
          ? 'bottomLeft'
          : selectedSlot === 2
            ? 'bottomRight'
            : null
      : selectedSlot === 0
        ? 'topLeft'
        : selectedSlot === 1
          ? 'topRight'
          : selectedSlot === 2
            ? 'bottom'
            : null

  // Record trial data
  const trialData = {
    round: currentBlock.value.round,
    blockSequencePosition: currentBlock.value.blockSequencePosition,
    miniBlockType: currentBlock.value.miniBlockType,
    blockType: currentBlock.value.blockType,
    trialInBlock: currentTrialInBlock.value,
    selectionRT: selectionRT.value,
    confidenceRT: confidenceRT.value,
    wheelPosition,
    triangleOrientation,
    ...currentTrialData.value,
    selectedWheel: selectedWheel.value,
    isApproved: isApproved.value,
    confidenceRating: confidenceRating.value,
    trialPoints: trialPoints.value,
    totalPoints: totalPoints.value,
    timestamp: Date.now(),
  }
  // Non-agency only: whether they clicked the computer-chosen wheel within the time limit
  if (currentBlock.value.blockType === 'noAgency') {
    trialData.acknowledgedComputerChoice = computerChoiceAcknowledged.value
  }

  results.value.push(trialData)
  if (!IS_PRACTICE) {
    api.recordData(trialData)
    api.saveData()
  }

  // Reset trial state
  selectedWheel.value = null
  computerSelectedWheel.value = null
  computerChoiceAcknowledged.value = false
  confidenceRating.value = null
  spinComplete.value = false
  isApproved.value = null
  trialPoints.value = 0
  selectionRT.value = null
  confidenceRT.value = null

  // Move to next trial within current sub-block
  currentTrialInBlock.value++

  // If sub-block is complete (4 trials)
  if (currentTrialInBlock.value >= 4) {
    // After each 4-trial post-block, ask BOTH:
    // - "Happy with your lottery outcome?" (satisfaction)
    // - control feeling question
    // Order is counterbalanced per post-block.
    if (isHappyFirstForCurrentPostBlock.value) {
      if (currentBlock.value.blockType === 'agency') {
        phase.value = phases.AGENCY_SATISFACTION
      } else {
        phase.value = phases.NO_AGENCY_SATISFACTION
      }
    } else {
      phase.value = phases.CONTROL_QUESTION
    }
  } else {
    if (currentBlock.value.blockType === 'agency') {
      shuffleWheelCornerIds()
      phase.value = phases.CHOICE
    } else {
      // For non-agency, the computer selects on every trial; go directly
      // back to the computer-choice screen.
      startNonAgencyComputerChoice()
    }
  }
}

const completeAgencySatisfaction = () => {
  satisfactionRT.value = satisfactionPhaseStartedAt.value ? Date.now() - satisfactionPhaseStartedAt.value : null
  if (!IS_PRACTICE) {
    api.recordData({
      round: currentBlock.value.round,
      blockSequencePosition: currentBlock.value.blockSequencePosition,
      miniBlockType: currentBlock.value.miniBlockType,
      blockType: currentBlock.value.blockType,
      miniBlockWinCategory: getMiniBlockWinCategory(currentBlock.value.miniBlockType),
      satisfactionRT: satisfactionRT.value,
      controlRT: controlRT.value,
      agencySatisfaction: agencySatisfaction.value,
    })
    api.saveData()
  }
  // Clear local state; control question might come next.
  agencySatisfaction.value = null

  if (isHappyFirstForCurrentPostBlock.value) {
    // Happy question was asked first, so now show control.
    controlRating.value = null
    phase.value = phases.CONTROL_QUESTION
  } else {
    // Control was asked first, so advance after happy.
    advanceAfterPostBlockQuestions()
  }
}

const completeNoAgencySatisfaction = () => {
  satisfactionRT.value = satisfactionPhaseStartedAt.value ? Date.now() - satisfactionPhaseStartedAt.value : null
  if (!IS_PRACTICE) {
    api.recordData({
      round: currentBlock.value.round,
      blockSequencePosition: currentBlock.value.blockSequencePosition,
      miniBlockType: currentBlock.value.miniBlockType,
      blockType: currentBlock.value.blockType,
      miniBlockWinCategory: getMiniBlockWinCategory(currentBlock.value.miniBlockType),
      satisfactionRT: satisfactionRT.value,
      controlRT: controlRT.value,
      noAgencySatisfaction: noAgencySatisfaction.value,
    })
    api.saveData()
  }
  // Clear local state; control question might come next.
  noAgencySatisfaction.value = null

  if (isHappyFirstForCurrentPostBlock.value) {
    // Happy question was asked first, so now show control.
    controlRating.value = null
    phase.value = phases.CONTROL_QUESTION
  } else {
    // Control was asked first, so advance after happy.
    advanceAfterPostBlockQuestions()
  }
}

const completeControlQuestion = () => {
  if (controlRating.value === null) return

  controlRT.value = controlPhaseStartedAt.value ? Date.now() - controlPhaseStartedAt.value : null
  if (!IS_PRACTICE) {
    const payload = {
      round: currentBlock.value.round,
      blockSequencePosition: currentBlock.value.blockSequencePosition,
      miniBlockType: currentBlock.value.miniBlockType,
      blockType: currentBlock.value.blockType,
      miniBlockWinCategory: getMiniBlockWinCategory(currentBlock.value.miniBlockType),
      satisfactionRT: satisfactionRT.value,
      controlRT: controlRT.value,
    }
    // Store control rating in both condition keys so analyses can separate by block type.
    if (currentBlock.value.blockType === 'agency') {
      payload.agencyControlRating = controlRating.value
      payload.noAgencyControlRating = null
    } else {
      payload.noAgencyControlRating = controlRating.value
      payload.agencyControlRating = null
    }
    api.recordData(payload)
    api.saveData()
  }

  // Capture locally and clear so the UI can't "carry" old state.
  controlRating.value = null

  if (isHappyFirstForCurrentPostBlock.value) {
    // Happy was asked first, so now advance after control.
    advanceAfterPostBlockQuestions()
  } else {
    // Control was asked first, so now show the happy question.
    if (currentBlock.value.blockType === 'agency') {
      agencySatisfaction.value = null
      phase.value = phases.AGENCY_SATISFACTION
    } else {
      noAgencySatisfaction.value = null
      phase.value = phases.NO_AGENCY_SATISFACTION
    }
  }
}

const downloadResults = () => {
  const summary = {
    participantId: Date.now().toString(),
    completedTrials: results.value.length,
    averageConfidence: results.value.reduce((sum, t) => sum + t.confidenceRating, 0) / results.value.length,
    averageSatisfaction: results.value.reduce((sum, t) => sum + t.satisfactionRating, 0) / results.value.length,
    agencyRate: results.value.filter(t => t.agency).length / results.value.length,
    winRate: results.value.filter(t => t.outcomeWin).length / results.value.length,
    completedAt: new Date().toISOString()
  }
  
  const exportData = {
    summary,
    trials: results.value,
    miniBlocks: miniBlocks.value
  }
  
  const dataStr = JSON.stringify(exportData, null, 2)
  const dataBlob = new Blob([dataStr], { type: 'application/json' })
  const url = URL.createObjectURL(dataBlob)
  
  const link = document.createElement('a')
  link.href = url
  link.download = `roulette_experiment_${summary.participantId}.json`
  document.body.appendChild(link)
  link.click()
  document.body.removeChild(link)
  URL.revokeObjectURL(url)
  
  api.log.log('Results downloaded')
}

const finish = () => {
  api.goNextView()
}

// Initialize on mount
onMounted(async () => {
  // Lock page scrolling for the entire spinning-wheel task (practice + main)
  previousOverflow.html = document.documentElement.style.overflow
  previousOverflow.body = document.body.style.overflow
  document.documentElement.style.overflow = 'hidden'
  document.body.style.overflow = 'hidden'

  // Ensure Firebase anonymous auth is established early and wait for doc creation
  await api.connectDB()
  initializeExperiment()
  const clamp = (n, min, max) => Math.max(min, Math.min(max, n))
  const setSize = () => {
    // Derive size from viewport width so choice and spin phases match
    const vw = window.innerWidth
    const gap = 24
    // Mobile-first sizing: larger wheels on phones, consistent scale on larger screens
    if (vw < 640) {
      if (phase.value === phases.CHOICE) {
        wheelSize.value = clamp(Math.floor(vw * 0.6), 120, 220)
      } else if (phase.value === phases.SPIN) {
        wheelSize.value = clamp(Math.floor(vw * 0.65), 140, 240)
      } else {
        wheelSize.value = clamp(Math.floor(vw * 0.55), 110, 210)
      }
    } else {
      const base = Math.floor((vw - gap * 2) / 3)
      wheelSize.value = clamp(base, 120, 220)
    }
  }
  setSize()
  window.addEventListener('resize', setSize)
})
onUnmounted(() => {
  window.removeEventListener('resize', () => {})
  document.documentElement.style.overflow = previousOverflow.html
  document.body.style.overflow = previousOverflow.body
})

watch(() => phase.value, () => {
  // Recompute wheel size when the layout changes
  setTimeout(() => {
    const el = containerEl.value
    if (el) {
      const event = new Event('resize')
      window.dispatchEvent(event)
    }
  }, 0)
})

// Respect toggle changes during the spin phase
watch(animationsEnabled, (newValue) => {
  if (phase.value === phases.SPIN && !newValue) {
    // Immediately complete spin when animation is turned off mid-spin
    spinComplete.value = true
  }
})

// Autofill function for development
const autofill = () => {
  if (api.config.mode === 'development' || api.config.mode === 'presentation') {
    // Autofill all trials
    while (currentTrial.value < totalTrials) {
      selectedWheel.value = Math.floor(Math.random() * 3)
      confidenceRating.value = Math.floor(Math.random() * 101)
      satisfactionRating.value = Math.floor(Math.random() * 101)
      completeCurrentTrial()
    }
    api.log.warn('DEV MODE: Experiment autofilled')
  }
}

api.setAutofill(autofill)
</script>

<template>
  <ConstrainedPage
    :responsiveUI="api.config.responsiveUI"
    :fluidHeight="true"
    class="p-4 md:p-8 relative overflow-hidden overflow-x-hidden mt-0 mb-0 h-screen"
  >
    <!-- Instructions Phase -->
    <div v-if="phase === phases.INSTRUCTIONS" class="text-center space-y-6">
      <h1 class="text-3xl font-bold">Spinning Wheel Experiment</h1>
      <div class="max-w-2xl mx-auto space-y-4">
        <p v-if="IS_PRACTICE" class="text-lg">
          Before the main task, you will complete a short practice. The three wheels always have equal chances of winning.
          Each WIN earns {{ WIN_POINTS }} points; losses earn 0 points, but no points are deducted. The points earned during these practice rounds do not count.
        </p>
        <template v-else>
          <p class="text-lg">
            The main task consists of {{ totalTrials }} trials organised in mini-blocks of 4. Your total points will be
            tracked throughout.
          </p>
        </template>
      </div>
      <Button @click="startExperiment" size="lg">
        {{ IS_PRACTICE ? 'Start Practice' : 'Start Experiment' }}
      </Button>
    </div>

    <!-- Block cue: "you decide" / "computer decides" before each 4-trial block -->
    <div v-else-if="phase === phases.BLOCK_CUE" class="text-center">
      <div class="flex flex-col items-center justify-center min-h-[50vh] gap-[7.5rem]">
        <h2 class="text-2xl sm:text-3xl font-semibold">
          <template v-if="blockCueType === 'agency'">
            For the next 4 trials, <span class="font-bold">you decide</span>.
          </template>
          <template v-else>
            For the next 4 trials, <span class="font-bold">the computer decides</span>.
          </template>
        </h2>
        <Button @click="proceedFromBlockCue" size="lg">
          Continue
        </Button>
      </div>
    </div>

    <!-- Choice Phase (no trial/mini-block label; block cue already states you decide / computer decides) -->
    <div v-else-if="phase === phases.CHOICE" class="space-y-6">
      <div class="pt-10 sm:pt-16 md:pt-24 lg:pt-28"></div>
      <p class="text-center text-xl sm:text-2xl font-semibold text-foreground">Select a wheel</p>
      <div
        ref="containerEl"
        class="relative mx-auto"
        :style="{ width: `${pyramidWidthPx}px`, height: `${pyramidHeightPx}px` }"
      >
        <template v-if="isPointUp">
          <!-- Point-up pyramid: 1 wheel on top, 2 wheels on the base -->
          <RouletteWheel
            :key="`choice-${absoluteTrialNumber}-top-${wheelCornerIds[0]}`"
            :probability="currentTrialData.probability"
            :wheel-index="wheelCornerIds[0]"
            :size="wheelSize"
            :style="{ position: 'absolute', left: `${pyramidCornerOffsetPx}px`, top: '0px' }"
            :is-selected="currentSubBlock === 'agency' && selectedWheel === wheelCornerIds[0]"
            :is-computer-choice="false"
            :disabled="currentSubBlock === 'noAgency'"
            @click="handleWheelChoice(wheelCornerIds[0])"
          />

          <!-- Base-left -->
          <RouletteWheel
            :key="`choice-${absoluteTrialNumber}-bl-${wheelCornerIds[1]}`"
            :probability="currentTrialData.probability"
            :wheel-index="wheelCornerIds[1]"
            :size="wheelSize"
            :style="{ position: 'absolute', left: '0px', top: `${pyramidBottomY}px` }"
            :is-selected="currentSubBlock === 'agency' && selectedWheel === wheelCornerIds[1]"
            :is-computer-choice="false"
            :disabled="currentSubBlock === 'noAgency'"
            @click="handleWheelChoice(wheelCornerIds[1])"
          />

          <!-- Base-right -->
          <RouletteWheel
            :key="`choice-${absoluteTrialNumber}-br-${wheelCornerIds[2]}`"
            :probability="currentTrialData.probability"
            :wheel-index="wheelCornerIds[2]"
            :size="wheelSize"
            :style="{
              position: 'absolute',
              left: `${pyramidWidthPx - wheelSize}px`,
              top: `${pyramidBottomY}px`,
            }"
            :is-selected="currentSubBlock === 'agency' && selectedWheel === wheelCornerIds[2]"
            :is-computer-choice="false"
            :disabled="currentSubBlock === 'noAgency'"
            @click="handleWheelChoice(wheelCornerIds[2])"
          />
        </template>

        <template v-else>
          <!-- Point-down pyramid: 2 wheels on top, 1 wheel on the base -->
          <!-- Top-left -->
          <RouletteWheel
            :key="`choice-${absoluteTrialNumber}-tl-${wheelCornerIds[0]}`"
            :probability="currentTrialData.probability"
            :wheel-index="wheelCornerIds[0]"
            :size="wheelSize"
            :style="{ position: 'absolute', left: '0px', top: '0px' }"
            :is-selected="currentSubBlock === 'agency' && selectedWheel === wheelCornerIds[0]"
            :is-computer-choice="false"
            :disabled="currentSubBlock === 'noAgency'"
            @click="handleWheelChoice(wheelCornerIds[0])"
          />

          <!-- Top-right -->
          <RouletteWheel
            :key="`choice-${absoluteTrialNumber}-tr-${wheelCornerIds[1]}`"
            :probability="currentTrialData.probability"
            :wheel-index="wheelCornerIds[1]"
            :size="wheelSize"
            :style="{
              position: 'absolute',
              left: `${pyramidWidthPx - wheelSize}px`,
              top: '0px',
            }"
            :is-selected="currentSubBlock === 'agency' && selectedWheel === wheelCornerIds[1]"
            :is-computer-choice="false"
            :disabled="currentSubBlock === 'noAgency'"
            @click="handleWheelChoice(wheelCornerIds[1])"
          />

          <!-- Base (bottom center) -->
          <RouletteWheel
            :key="`choice-${absoluteTrialNumber}-bottom-${wheelCornerIds[2]}`"
            :probability="currentTrialData.probability"
            :wheel-index="wheelCornerIds[2]"
            :size="wheelSize"
            :style="{ position: 'absolute', left: `${pyramidCornerOffsetPx}px`, top: `${pyramidBottomY}px` }"
            :is-selected="currentSubBlock === 'agency' && selectedWheel === wheelCornerIds[2]"
            :is-computer-choice="false"
            :disabled="currentSubBlock === 'noAgency'"
            @click="handleWheelChoice(wheelCornerIds[2])"
          />
        </template>
      </div>
      
    </div>

    <!-- Approval Phase (used for non-agency only) -->
    <div v-else-if="phase === phases.APPROVAL" class="space-y-6">
      <div class="flex flex-col items-center justify-center min-h-[40vh] sm:min-h-[45vh] w-full">
        <div class="text-center mb-4">
          <h2 class="text-xl font-bold mb-1">Computer&apos;s Choice</h2>
          <p class="text-muted-foreground">
            The computer has selected one of the wheels. Please click the pulsing wheel within a few seconds to continue.
          </p>
        </div>

      <div
        ref="containerEl"
        class="relative mx-auto"
        :style="{ width: `${pyramidWidthPx}px`, height: `${pyramidHeightPx}px` }"
      >
        <template v-if="isPointUp">
          <!-- Point-up pyramid: 1 wheel on top, 2 wheels on the base -->
          <!-- Top -->
          <RouletteWheel
            :key="`approval-${absoluteTrialNumber}-top-${wheelCornerIds[0]}`"
            :probability="currentTrialData.probability"
            :wheel-index="wheelCornerIds[0]"
            :size="wheelSize"
            :style="{ position: 'absolute', left: `${pyramidCornerOffsetPx}px`, top: '0px' }"
            :is-selected="false"
            :is-computer-choice="computerSelectedWheel === wheelCornerIds[0]"
            :disabled="wheelCornerIds[0] !== computerSelectedWheel"
            @click="handleComputerChoiceConfirm(wheelCornerIds[0])"
          />

          <!-- Base-left -->
          <RouletteWheel
            :key="`approval-${absoluteTrialNumber}-bl-${wheelCornerIds[1]}`"
            :probability="currentTrialData.probability"
            :wheel-index="wheelCornerIds[1]"
            :size="wheelSize"
            :style="{ position: 'absolute', left: '0px', top: `${pyramidBottomY}px` }"
            :is-selected="false"
            :is-computer-choice="computerSelectedWheel === wheelCornerIds[1]"
            :disabled="wheelCornerIds[1] !== computerSelectedWheel"
            @click="handleComputerChoiceConfirm(wheelCornerIds[1])"
          />

          <!-- Base-right -->
          <RouletteWheel
            :key="`approval-${absoluteTrialNumber}-br-${wheelCornerIds[2]}`"
            :probability="currentTrialData.probability"
            :wheel-index="wheelCornerIds[2]"
            :size="wheelSize"
            :style="{
              position: 'absolute',
              left: `${pyramidWidthPx - wheelSize}px`,
              top: `${pyramidBottomY}px`,
            }"
            :is-selected="false"
            :is-computer-choice="computerSelectedWheel === wheelCornerIds[2]"
            :disabled="wheelCornerIds[2] !== computerSelectedWheel"
            @click="handleComputerChoiceConfirm(wheelCornerIds[2])"
          />
        </template>

        <template v-else>
          <!-- Point-down pyramid: 2 wheels on top, 1 wheel on the base -->
          <!-- Top-left -->
          <RouletteWheel
            :key="`approval-${absoluteTrialNumber}-tl-${wheelCornerIds[0]}`"
            :probability="currentTrialData.probability"
            :wheel-index="wheelCornerIds[0]"
            :size="wheelSize"
            :is-selected="false"
            :is-computer-choice="computerSelectedWheel === wheelCornerIds[0]"
            :disabled="wheelCornerIds[0] !== computerSelectedWheel"
            :style="{ position: 'absolute', left: '0px', top: '0px' }"
            @click="handleComputerChoiceConfirm(wheelCornerIds[0])"
          />

          <!-- Top-right -->
          <RouletteWheel
            :key="`approval-${absoluteTrialNumber}-tr-${wheelCornerIds[1]}`"
            :probability="currentTrialData.probability"
            :wheel-index="wheelCornerIds[1]"
            :size="wheelSize"
            :is-selected="false"
            :is-computer-choice="computerSelectedWheel === wheelCornerIds[1]"
            :disabled="wheelCornerIds[1] !== computerSelectedWheel"
            :style="{
              position: 'absolute',
              left: `${pyramidWidthPx - wheelSize}px`,
              top: '0px',
            }"
            @click="handleComputerChoiceConfirm(wheelCornerIds[1])"
          />

          <!-- Base (bottom center) -->
          <RouletteWheel
            :key="`approval-${absoluteTrialNumber}-bottom-${wheelCornerIds[2]}`"
            :probability="currentTrialData.probability"
            :wheel-index="wheelCornerIds[2]"
            :size="wheelSize"
            :is-selected="false"
            :is-computer-choice="computerSelectedWheel === wheelCornerIds[2]"
            :disabled="wheelCornerIds[2] !== computerSelectedWheel"
            :style="{ position: 'absolute', left: `${pyramidCornerOffsetPx}px`, top: `${pyramidBottomY}px` }"
            @click="handleComputerChoiceConfirm(wheelCornerIds[2])"
          />
        </template>
      </div>
      </div>
    </div>

    <!-- Confidence Rating Phase -->
    <div v-else-if="phase === phases.CONFIDENCE" class="space-y-6">
      <div class="flex flex-col items-center justify-center min-h-[40vh] sm:min-h-[45vh] w-full">
        <div class="text-center mb-2">
          <h2 class="text-xl font-bold mb-1">Rate Your Confidence</h2>
          
        </div>
      <RatingScale
        label=""
        :min="0"
        :max="100"
        :value="confidenceRating"
        leftIcon="thumbs"
        :hideLabels="true"
        :hideValue="true"
        :wide="true"
        widthClass="w-[40vw] md:w-[35vw] lg:w-[30vw]"
        trackHeightClass="h-[12px]"
        :largeIcons="true"
        @change="handleConfidenceRating"
      />
      </div>
      <div v-if="confidenceRating !== null" class="text-center mt-2">
        <Button @click="proceedToSpin" size="lg">
          Continue
        </Button>
      </div>
    </div>

    <!-- Spin Phase -->
    <div v-else-if="phase === phases.SPIN" class="space-y-6">
      <div class="text-center">
        <h2 class="text-xl sm:text-2xl md:text-3xl font-bold mb-4">{{ animationsEnabled ? 'Wheel Spinning...' : 'Outcome' }}</h2>
        <p
          class="text-muted-foreground"
          :class="{ invisible: !animationsEnabled }"
        >
          The selected wheel is spinning to reveal the outcome.
        </p>
      </div>
      
      <div
        ref="containerEl"
        class="relative mx-auto"
        :style="{ width: `${pyramidWidthPx}px`, height: `${pyramidHeightPx}px` }"
      >
        <template v-if="isPointUp">
          <!-- Point-up pyramid: 1 wheel on top, 2 wheels on the base -->
          <RouletteWheel
            :key="`spin-${absoluteTrialNumber}-top-${wheelCornerIds[0]}`"
            :probability="currentTrialData?.probability || 0.5"
            :wheel-index="wheelCornerIds[0]"
            :size="wheelSize"
            :is-selected="false"
            :disabled="true"
            :style="{ position: 'absolute', left: `${pyramidCornerOffsetPx}px`, top: '0px' }"
            :is-spinning="isWheelSpinning && selectedWheel === wheelCornerIds[0]"
            :outcome="selectedWheel === wheelCornerIds[0] ? currentTrialData?.outcomeWin : null"
            :is-computer-choice="false"
            @spin-complete="handleSpinComplete"
          />

          <!-- Base-left -->
          <RouletteWheel
            :key="`spin-${absoluteTrialNumber}-bl-${wheelCornerIds[1]}`"
            :probability="currentTrialData?.probability || 0.5"
            :wheel-index="wheelCornerIds[1]"
            :size="wheelSize"
            :is-selected="false"
            :disabled="true"
            :style="{ position: 'absolute', left: '0px', top: `${pyramidBottomY}px` }"
            :is-spinning="isWheelSpinning && selectedWheel === wheelCornerIds[1]"
            :outcome="selectedWheel === wheelCornerIds[1] ? currentTrialData?.outcomeWin : null"
            :is-computer-choice="false"
            @spin-complete="handleSpinComplete"
          />

          <!-- Base-right -->
          <RouletteWheel
            :key="`spin-${absoluteTrialNumber}-br-${wheelCornerIds[2]}`"
            :probability="currentTrialData?.probability || 0.5"
            :wheel-index="wheelCornerIds[2]"
            :size="wheelSize"
            :is-selected="false"
            :disabled="true"
            :style="{
              position: 'absolute',
              left: `${pyramidWidthPx - wheelSize}px`,
              top: `${pyramidBottomY}px`,
            }"
            :is-spinning="isWheelSpinning && selectedWheel === wheelCornerIds[2]"
            :outcome="selectedWheel === wheelCornerIds[2] ? currentTrialData?.outcomeWin : null"
            :is-computer-choice="false"
            @spin-complete="handleSpinComplete"
          />
        </template>

        <template v-else>
          <!-- Point-down pyramid: 2 wheels on top, 1 wheel on the base -->
          <!-- Top-left -->
          <RouletteWheel
            :key="`spin-${absoluteTrialNumber}-tl-${wheelCornerIds[0]}`"
            :probability="currentTrialData?.probability || 0.5"
            :wheel-index="wheelCornerIds[0]"
            :size="wheelSize"
            :is-selected="false"
            :disabled="true"
            :style="{ position: 'absolute', left: '0px', top: '0px' }"
            :is-spinning="isWheelSpinning && selectedWheel === wheelCornerIds[0]"
            :outcome="selectedWheel === wheelCornerIds[0] ? currentTrialData?.outcomeWin : null"
            :is-computer-choice="false"
            @spin-complete="handleSpinComplete"
          />

          <!-- Top-right -->
          <RouletteWheel
            :key="`spin-${absoluteTrialNumber}-tr-${wheelCornerIds[1]}`"
            :probability="currentTrialData?.probability || 0.5"
            :wheel-index="wheelCornerIds[1]"
            :size="wheelSize"
            :is-selected="false"
            :disabled="true"
            :style="{
              position: 'absolute',
              left: `${pyramidWidthPx - wheelSize}px`,
              top: '0px',
            }"
            :is-spinning="isWheelSpinning && selectedWheel === wheelCornerIds[1]"
            :outcome="selectedWheel === wheelCornerIds[1] ? currentTrialData?.outcomeWin : null"
            :is-computer-choice="false"
            @spin-complete="handleSpinComplete"
          />

          <!-- Base (bottom center) -->
          <RouletteWheel
            :key="`spin-${absoluteTrialNumber}-bottom-${wheelCornerIds[2]}`"
            :probability="currentTrialData?.probability || 0.5"
            :wheel-index="wheelCornerIds[2]"
            :size="wheelSize"
            :is-selected="false"
            :disabled="true"
            :style="{ position: 'absolute', left: `${pyramidCornerOffsetPx}px`, top: `${pyramidBottomY}px` }"
            :is-spinning="isWheelSpinning && selectedWheel === wheelCornerIds[2]"
            :outcome="selectedWheel === wheelCornerIds[2] ? currentTrialData?.outcomeWin : null"
            :is-computer-choice="false"
            @spin-complete="handleSpinComplete"
          />
        </template>
      </div>
      
      <div v-if="spinComplete" class="text-center">
        <div class="text-3xl font-bold mb-4" :class="currentTrialData.outcomeWin ? 'text-green-600' : 'text-red-600'">
          {{ currentTrialData.outcomeWin ? 'WIN!' : 'LOSE' }}
        </div>
        <div class="text-muted-foreground mb-4">
          +{{ trialPoints }} points (Total: {{ displayTotalPoints }})
        </div>
        <Button @click="completeCurrentTrial" size="lg">
          Continue
        </Button>
      </div>
    </div>

    <!-- Agency Satisfaction Phase -->
    <div v-else-if="phase === phases.AGENCY_SATISFACTION" class="space-y-6">
      <div class="flex flex-col items-center justify-center min-h-[40vh] sm:min-h-[45vh] w-full">
        <div class="text-center mb-2">
          <h2 class="text-xl font-bold mb-1">Block Complete</h2>
          <p class="text-muted-foreground">Over the last four trials, how happy were you with the outcomes?</p>
        </div>
        <RatingScale
          label=""
          :min="0"
          :max="100"
          :value="agencySatisfaction"
          leftIcon="faces"
          :hideLabels="true"
          :hideValue="true"
          :wide="true"
          widthClass="w-[40vw] md:w-[35vw] lg:w-[30vw]"
          trackHeightClass="h-[12px]"
          :largeIcons="true"
          @change="(val) => agencySatisfaction = val"
        />
      </div>
      <div class="text-center mt-2">
        <Button @click="completeAgencySatisfaction" :disabled="agencySatisfaction === null" size="lg">
          Continue
        </Button>
      </div>
    </div>

    <!-- No Agency Satisfaction Phase -->
    <div v-else-if="phase === phases.NO_AGENCY_SATISFACTION" class="space-y-6">
      <div class="flex flex-col items-center justify-center min-h-[40vh] sm:min-h-[45vh] w-full">
        <div class="text-center mb-2">
          <h2 class="text-xl font-bold mb-1">Block Complete</h2>
          <p class="text-muted-foreground">Over the last four trials, how happy were you with the outcomes?</p>
        </div>
        <RatingScale
          label=""
          :min="0"
          :max="100"
          :value="noAgencySatisfaction"
          leftIcon="faces"
          :hideLabels="true"
          :hideValue="true"
          :wide="true"
          widthClass="w-[40vw] md:w-[35vw] lg:w-[30vw]"
          trackHeightClass="h-[12px]"
          :largeIcons="true"
          @change="(val) => noAgencySatisfaction = val"
        />
      </div>
      <div class="text-center mt-2">
        <Button @click="completeNoAgencySatisfaction" :disabled="noAgencySatisfaction === null" size="lg">
          Continue
        </Button>
      </div>
    </div>

    <!-- Control Question Phase -->
    <div v-else-if="phase === phases.CONTROL_QUESTION" class="space-y-6">
      <div class="flex flex-col items-center justify-center min-h-[40vh] sm:min-h-[45vh] w-full">
        <div class="text-center mb-4 max-w-2xl mx-auto px-2">
          <h2 class="text-xl font-bold mb-1">Block Complete</h2>
          <p class="text-muted-foreground">
            Over the last four trials, how happy were you with the control you had over your choices?
          </p>
        </div>

        <RatingScale
          label=""
          :min="0"
          :max="100"
          :value="controlRating"
          leftIcon="faces"
          :hideLabels="true"
          :hideValue="true"
          :wide="true"
          widthClass="w-[40vw] md:w-[35vw] lg:w-[30vw]"
          trackHeightClass="h-[12px]"
          :largeIcons="true"
          @change="(val) => (controlRating = val)"
        />
      </div>

      <div class="text-center">
        <Button @click="completeControlQuestion" :disabled="controlRating === null" size="lg">
          Continue
        </Button>
      </div>
    </div>

    <!-- Practice tutorial overlays -->
    <!-- 1) Agency: first choice trial -->
    <div
      v-if="IS_PRACTICE && isAgencyTutorialTrial && tutorialStep === 0 && phase === phases.CHOICE"
      class="absolute inset-0 bg-black/50 flex items-center justify-center z-20"
    >
      <div class="bg-white rounded-lg shadow-lg max-w-lg p-6 text-left space-y-4">
        <h2 class="text-xl font-bold">Choosing a wheel</h2>
        <p class="text-foreground">
          Now you will do a practice round. After this, you will take a short quiz, and then the main experiment will begin.
        </p>
        <p class="text-muted-foreground">
          You will always see three wheels. <span class="font-bold">Green is the winning colour</span>: if after spinning, the hand is pointing to a green field, you <span class="font-bold">win 50 points</span>. Red is the losing colour: if after spinning, the hand is pointing to a red field, you <span class="font-bold">win 0 points</span>. All three wheels have the same probability of winning – there is no “better” wheel. In <span class="font-bold">you decide blocks</span>, click on one wheel to select it. You will now practice the selection. Note that points won in the practice round do not count towards your total.
        </p>
        <div class="text-right">
          <Button size="sm" @click="tutorialStep = 1">Got it</Button>
        </div>
      </div>
    </div>

    <!-- 2) Agency: first confidence rating -->
    <div
      v-if="IS_PRACTICE && isAgencyTutorialTrial && tutorialStep === 1 && phase === phases.CONFIDENCE"
      class="absolute inset-0 bg-black/50 flex items-center justify-center z-20"
    >
      <div class="bg-white rounded-lg shadow-lg max-w-lg p-6 text-left space-y-4">
        <h2 class="text-xl font-bold">Confidence rating</h2>
        <p>
          After each trial, rate how confident you are about wining. Move the slider from “not confident at
          all” to “extremely confident”. You will do this after every trial in the task
        </p>
        <div class="text-right">
          <Button size="sm" @click="tutorialStep = 2">Got it</Button>
        </div>
      </div>
    </div>

    <!-- 3) Non-agency: first computer-choice screen (no timeout) -->
    <div
      v-if="IS_PRACTICE && isNonAgencyTutorialTrial && tutorialStep === 10 && phase === phases.APPROVAL"
      class="absolute inset-0 bg-black/50 flex items-center justify-center z-20"
    >
      <div class="bg-white rounded-lg shadow-lg max-w-lg p-6 text-left space-y-4">
        <h2 class="text-xl font-semibold">When <span class="font-bold">the computer decides</span></h2>
        <p class="text-foreground">
          In <span class="font-bold">the computer decides</span> blocks, the wheel will be chosen for you. You must click on the chosen wheel, which will be pulsing, to confirm. All three wheels again have the same probability of winning. You will now practice this block. As before, points won in the practice round do not count towards your total.
        </p>
        <div class="text-right">
          <Button size="sm" @click="tutorialStep = 11">Got it</Button>
        </div>
      </div>
    </div>

    <!-- Complete Phase -->
    <div v-else-if="phase === phases.COMPLETE" class="text-center space-y-6">
      <h1 class="text-3xl font-bold text-green-600">Experiment Complete!</h1>
      <div class="max-w-md mx-auto space-y-4">
        <p class="text-lg">
          Thank you for participating in this experiment.
        </p>
        <p>
          You completed {{ results.length }} trials. Your data has been recorded.
        </p>
        <div class="space-y-2 text-sm">
          <p>Average Confidence: {{ Math.round(results.reduce((sum, t) => sum + t.confidenceRating, 0) / results.length) }}%</p>
          <p>Average Satisfaction: {{ Math.round(results.reduce((sum, t) => sum + t.satisfactionRating, 0) / results.length) }}%</p>
          <p>Win Rate: {{ Math.round((results.filter(t => t.outcomeWin).length / results.length) * 100) }}%</p>
        </div>
      </div>
      
      <div class="space-x-4">
        <Button @click="downloadResults" variant="outline">
          Download Results
        </Button>
        <Button @click="finish">
          Continue
        </Button>
      </div>
    </div>
  </ConstrainedPage>
</template>
