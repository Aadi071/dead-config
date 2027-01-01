// error TS18046
// Gives errors in catch the type "unknown" instead of "any".
// needs: {"strictNullChecks": true}
export function message(): string {
  try {
    return "";
  } catch (error) {
    return error.message;
  }
}
