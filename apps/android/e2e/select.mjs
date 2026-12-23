/** Which scenarios a run was asked for: all of them, or `--only a,b`. */
export function selectScenarios(scenarios, args) {
  let selected = scenarios;
  let list = false;
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === '--list') list = true;
    else if (args[i] === '--only') {
      const wanted = (args[(i += 1)] ?? '').split(',').filter(Boolean);
      const unknown = wanted.filter((name) => !scenarios.some((entry) => entry.name === name));
      if (wanted.length === 0 || unknown.length > 0) {
        const names = scenarios.map(({ name }) => name).join(', ');
        throw new Error(`--only: no scenario "${unknown.join('", "')}". There are: ${names}`);
      }
      selected = scenarios.filter(({ name }) => wanted.includes(name));
    } else throw new Error(`unknown argument: ${args[i]}`);
  }
  return { selected, list };
}
