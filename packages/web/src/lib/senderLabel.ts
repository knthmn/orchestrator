export function senderLabel(user: { name: string; email: string }) {
  const name = user.name.trim();
  const email = user.email.trim();
  return name === "" || name.toLowerCase() === email.toLowerCase()
    ? email
    : `${name} (${email})`;
}
