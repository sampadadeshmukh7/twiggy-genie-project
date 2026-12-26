export default function FoodArt({ variant = 0 }: { variant?: number }) {
  const id = "food" + variant;
  const colors = ["#b84a18", "#d68a24", "#86602a", "#a34521"];
  return <svg viewBox="0 0 240 240" aria-hidden="true" className="food-art">
    <defs>
      <radialGradient id={id + "plate"}><stop stopColor="#ead7aa"/><stop offset=".78" stopColor="#b79350"/><stop offset=".9" stopColor="#f3d99a"/><stop offset="1" stopColor="#795121"/></radialGradient>
      <radialGradient id={id + "curry"}><stop stopColor="#f1a536"/><stop offset="1" stopColor={colors[variant % 4]}/></radialGradient>
    </defs>
    <circle cx="121" cy="125" r="109" fill="#2b140b" opacity=".24"/>
    <circle cx="118" cy="116" r="108" fill={`url(#${id}plate)`}/>
    <circle cx="118" cy="116" r="94" fill="none" stroke="#89612b" strokeWidth="2"/>
    {Array.from({length: 64}, (_, i) => <circle key={i} cx={(118 + 101 * Math.cos(i * Math.PI / 32)).toFixed(2)} cy={(116 + 101 * Math.sin(i * Math.PI / 32)).toFixed(2)} r="1.5" fill="#795121"/>)}
    <circle cx="90" cy="91" r="43" fill="#76511f"/><circle cx="90" cy="88" r="39" fill="#e0b66a"/>
    <circle cx="90" cy="88" r="34" fill={`url(#${id}curry)`}/>
    {Array.from({length: 18}, (_, i) => <ellipse key={i} cx={(90 + 25 * Math.cos(i * 2.4) * Math.sqrt(i/18)).toFixed(2)} cy={(88 + 25 * Math.sin(i * 2.4) * Math.sqrt(i/18)).toFixed(2)} rx="4" ry="2.4" fill={i%3 ? "#eaa94d" : "#547c32"} transform={`rotate(${i*29} 90 88)`}/>)}
    <circle cx="157" cy="80" r="29" fill="#805b2a"/><circle cx="157" cy="78" r="25" fill="#66813b"/>
    {Array.from({length: 12}, (_, i) => <ellipse key={i} cx={(157 + 17 * Math.cos(i * 2.4)).toFixed(2)} cy={(78 + 17 * Math.sin(i * 2.4)).toFixed(2)} rx="4" ry="2" fill="#a4ac58"/>)}
    <path d="M57 144 Q68 119 99 127 L133 142 Q155 163 136 190 Q105 207 72 184 Q52 169 57 144Z" fill="#e7b96c" stroke="#a57537" strokeWidth="2"/>
    {Array.from({length: 28}, (_, i) => <ellipse key={i} cx={69+(i*17)%65} cy={140+(i*13)%41} rx="3.5" ry="2" fill={i%3 ? "#b87c37" : "#f6d899"}/>)}
    <circle cx="164" cy="151" r="29" fill="#805b2a"/><circle cx="164" cy="149" r="25" fill="#a83d21"/>
    <path d="M151 145 Q162 135 177 146 M155 154 Q167 144 174 155" stroke="#e89754" strokeWidth="3" fill="none"/>
  </svg>;
}