import React from 'react'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import '@testing-library/jest-dom'

import {
  onServiceWorkerUpdate,
  withServiceWorkerUpdater,
  WithServiceWorkerUpdaterOptions
} from '.'
import { InMemoryPersistenceService } from './PersistenceService'

const originalLocation = Object.getOwnPropertyDescriptor(window, 'location')
const originalWorker = Object.getOwnPropertyDescriptor(
  navigator,
  'serviceWorker'
)
const reload = jest.fn()
const register = jest.fn()
const scriptURL = 'https://example.org/service-worker.js'

beforeEach(() => {
  reload.mockReset()
  register.mockReset()
  Object.defineProperty(window, 'location', {
    configurable: true,
    value: { reload }
  })
  Object.defineProperty(navigator, 'serviceWorker', {
    configurable: true,
    value: Object.assign(new EventTarget(), {
      controller: { scriptURL },
      register
    })
  })
})

afterEach(() => {
  if (originalLocation)
    Object.defineProperty(window, 'location', originalLocation)
  if (originalWorker) {
    Object.defineProperty(navigator, 'serviceWorker', originalWorker)
  } else {
    Reflect.deleteProperty(navigator, 'serviceWorker')
  }
  jest.restoreAllMocks()
})

const renderUpdater = (options?: WithServiceWorkerUpdaterOptions) => {
  const Updater = withServiceWorkerUpdater(
    ({ newServiceWorkerDetected, onLoadNewServiceWorkerAccept }) => (
      <button
        disabled={!newServiceWorkerDetected}
        onClick={onLoadNewServiceWorkerAccept}
      >
        Update
      </button>
    ),
    options
  )
  render(<Updater />)
  return { button: screen.getByRole('button', { name: 'Update' }) }
}

const announce = (waiting: { postMessage: jest.Mock } | null) => {
  act(() => {
    onServiceWorkerUpdate({ waiting } as ServiceWorkerRegistration)
  })
}

const changeController = () => {
  navigator.serviceWorker.dispatchEvent(new Event('controllerchange'))
}

test('accepting an announced worker waits for controllerchange and reloads only once', () => {
  const postMessage = jest.fn()
  const log = jest.fn()
  const persistenceService = new InMemoryPersistenceService()
  const { button } = renderUpdater({ log, persistenceService })
  expect(button).toBeDisabled()

  announce({ postMessage })
  expect(button).toBeEnabled()
  expect(postMessage).not.toHaveBeenCalled()

  fireEvent.click(button)
  expect(register).not.toHaveBeenCalled()
  expect(postMessage).toHaveBeenCalledTimes(1)
  expect(postMessage).toHaveBeenCalledWith({ type: 'SKIP_WAITING' })
  expect(persistenceService.isUpdateNeeded()).toBe(true)
  expect(reload).not.toHaveBeenCalled()

  reload.mockImplementation(() => persistenceService.isUpdateNeeded())
  changeController()
  expect(reload).toHaveReturnedWith(false)
  changeController()
  expect(log).toHaveBeenCalledTimes(1)
  expect(reload).toHaveBeenCalledTimes(1)
})

test('a persisted update re-registers the controller and sends the configured message', async () => {
  const persistenceService = new InMemoryPersistenceService()
  persistenceService.setUpdateIsNeeded()
  const message = { action: 'activate' }
  const postMessage = jest.fn()
  register.mockResolvedValue({ waiting: { postMessage } })
  const { button } = renderUpdater({
    message,
    persistenceService,
    log: jest.fn()
  })

  expect(register).not.toHaveBeenCalled()
  fireEvent.click(button)
  expect(register).toHaveBeenCalledWith(scriptURL)
  await waitFor(() => expect(postMessage).toHaveBeenCalledWith(message))
  expect(reload).not.toHaveBeenCalled()

  changeController()
  expect(persistenceService.isUpdateNeeded()).toBe(false)
  expect(reload).toHaveBeenCalledTimes(1)
})

test('an announced registration without a waiting worker does not trigger a reload', () => {
  const { button } = renderUpdater()
  announce(null)
  fireEvent.click(button)
  changeController()
  expect(register).not.toHaveBeenCalled()
  expect(reload).not.toHaveBeenCalled()
})

test('handles a controller change as soon as the default message is sent', () => {
  const log = jest.spyOn(console, 'log').mockImplementation(() => {})
  const { button } = renderUpdater()
  announce({ postMessage: jest.fn(changeController) })

  fireEvent.click(button)
  expect(log).toHaveBeenCalledTimes(1)
  expect(reload).toHaveBeenCalledTimes(1)
})
