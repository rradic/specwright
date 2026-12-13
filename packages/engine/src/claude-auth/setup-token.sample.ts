/**
 * `claude setup-token`'s output as a terminal receives it, for the capture tests (ticket #43).
 *
 * `prompt` is recorded from the real command (Claude Code 2.1.346, through `script`, 80 columns)
 * up to where it waits for the code from the browser; only the sign-in URL's query is redacted.
 * Ink spaces words with cursor moves (`ESC[<n>G`), not spaces, so the capture reads the output as
 * a terminal would.
 *
 * `success` is what follows once the code is accepted. It was not recorded (that needs a
 * subscription login in a browser): it is written in the same terminal encoding from the wording
 * Claude Code prints, with a made-up token of the real shape (`sk-ant-oat01-` and base64url).
 */

export const prompt =
  "\x1b7\x1b[r\x1b8\x1b[?25h\x1b[?25l\x1b[?2004h\x1b[?2031h\x1b[?1004hWelcome\x1b[9Gto\x1b[12GClaude\x1b[19GCode\x1b[24Gv2.1.346\r\r\n\r\r\n\x1b[2GThis\x1b[7Gwill\x1b[12Gguide\x1b[18Gyou\x1b[22Gthrough\x1b[30Glong-lived\x1b[41G(1-year)\x1b[50Gauth\x1b[55Gtoken\x1b[61Gsetup\x1b[67Gfor\x1b[71Gyour\r\r\n\x1b[2GClaude\x1b[9Gaccount.\x1b[18GClaude\x1b[25Gsubscription\x1b[38Grequired.\r\r\n\r\r\n\x1b]11;?\x07\x1b[c\x1b[>0q\x1b[?u\x1b]7501;?\x07\x1b[c\x1b[2GBrowser\x1b[10Gdidn't\x1b[17Gopen?\x1b[23GUse\x1b[27Gthe\x1b[31GURL\x1b[35Gbelow\x1b[41Gto\x1b[44Gsign\x1b[49Gin\x1b[52G(c\x1b[55Gto\x1b[58Gcopy)\r\r\n\r\r\n\x1b]8;id=nye6qe;https://claude.ai/oauth/authorize?code=true&client_id=REDACTED\x07https://claude.ai/oauth/authorize?code=true&client_id=REDACTED\x1b]8;;\x07\r\r\n\r\r\n\x1b[2GHold\x1b[7GShift\x1b[13Gwhile\x1b[19Gselecting\x1b[29Gto\x1b[32Guse\x1b[36Gyour\x1b[41Gterminal's\x1b[52Gnative\x1b[59Gcopy\r\r\n\r\r\n\x1b[2GPaste\x1b[8Gcode\x1b[13Ghere\x1b[18Gif\x1b[21Gprompted\r\r\n\x1b[2G>\r\r\n\x1b[3C\x1b[1A\x1b[?25h"

/** A made-up token of the real shape; never a working credential. */
export const token = "sk-ant-oat01-Xq3vZ9_kP2mN8rT4wY6uB1cD5eF7gH0jL-sA2dF4gH6jK8lQ1wE3rT5yU7iO9pZxCvBnM0qW2eR4tY6uI8oP-AbCd3"

const line = (text: string) => `\x1b[2G${text.split(" ").join("\x1b[1C")}\r\r\n`

/** The token printed on one line, as on a terminal wider than it. */
export const success = [
  "\r\r\n",
  line("✓ Long-lived authentication token created successfully!"),
  "\r\r\n",
  line("Your OAuth token (valid for 1 year):"),
  "\r\r\n",
  line(token),
  "\r\r\n",
  line("Store this token securely. You won't be able to see it again."),
  "\r\r\n",
  line("Use this token by setting: export CLAUDE_CODE_OAUTH_TOKEN=<token>"),
  "\x1b[?25h"
].join("")

/** The same, with the token wrapped at 80 columns as Ink wraps a word longer than the line. */
export const wrapped = success.replace(line(token), line(token.slice(0, 78)) + line(token.slice(78)))
