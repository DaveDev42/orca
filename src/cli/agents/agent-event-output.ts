/** Writes one line at once; false when the reader closed the pipe. */
export function writeEventLine(line: string): Promise<boolean> {
  const { stdout } = process
  return new Promise((resolve, reject) => {
    // Node emits 'error' after this callback, so the listener stays on for a failed write.
    const onError = (): void => {}
    stdout.once('error', onError)
    stdout.write(`${line}\n`, (error) => {
      if (!error) {
        stdout.off('error', onError)
        resolve(true)
      } else if (
        'code' in error &&
        (error.code === 'EPIPE' || error.code === 'ERR_STREAM_DESTROYED')
      ) {
        resolve(false)
      } else {
        reject(error)
      }
    })
  })
}
