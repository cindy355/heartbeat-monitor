export function checkInCurlOptions(graceMinutes) {
  const options = ['--fail', '--connect-timeout', '3', '--max-time', '5'];
  // Integer-minute grace starts at 60 seconds. curl can finish its last
  // five-second attempt after the 48-second retry window has closed.
  if (Number(graceMinutes) >= 1) {
    options.push('--retry', '9', '--retry-delay', '4', '--retry-max-time', '48');
  }
  return options;
}

export function checkInCurlCommand(url, graceMinutes, windows = false) {
  return [windows ? 'curl.exe' : 'curl', ...checkInCurlOptions(graceMinutes), '"' + url + '"'].join(' ');
}
