export function isolatedDot(values: (number | null)[], color: string) {
  return function IsolatedDot(props: {
    cx?: number;
    cy?: number;
    index?: number;
  }) {
    const i = props.index ?? -1;
    const isolated =
      i >= 0 &&
      values[i] != null &&
      values[i - 1] == null &&
      values[i + 1] == null;
    return isolated ? (
      <circle key={i} cx={props.cx} cy={props.cy} r={2} fill={color} />
    ) : (
      <g key={i} />
    );
  };
}
