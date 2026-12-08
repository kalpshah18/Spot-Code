import { useState } from "react"

/** The Spot Code mark, drawn inline so its colours follow the brand palette (see index.css --spot-*). */
export const SpotMark = ({ className }: { className?: string }) => (
	<svg viewBox="118 165 564 470" className={className} role="img" aria-label="Spot Code logo">
		<g fill="none" strokeLinecap="round" strokeLinejoin="round">
			<polyline points="305,225 178,400 305,575" stroke="var(--spot-mark-chevron)" strokeWidth="60" />
			<polyline points="495,225 622,400 495,575" stroke="var(--spot-mark-chevron)" strokeWidth="60" />
			<circle cx="400" cy="400" r="125" stroke="var(--spot-ring)" strokeWidth="20" />
		</g>
		<circle cx="400" cy="400" r="70" fill="var(--spot-blue)" />
	</svg>
)

const RooHero = () => {
	const [isHovered, setIsHovered] = useState(false)

	return (
		<div
			className="mb-4 relative forced-color-adjust-none group flex flex-col items-center w-30 pt-4 overflow-clip"
			onMouseEnter={() => setIsHovered(true)}
			onMouseLeave={() => setIsHovered(false)}>
			<div
				style={{ animation: isHovered ? "smooth-bounce 1s ease-in-out infinite" : "none" }}
				className="z-5 mr-auto translate-y-0 transition-transform duration-500">
				<SpotMark className="h-10" />
			</div>
			<div
				className="w-[200%] -mt-0.25 h-0.5 overflow-hidden opacity-0 group-hover:opacity-70 transition-opacity duration-300"
				data-testid="roo-hero-ground">
				<div className="w-full border-b-1 group-hover:border-b-1 border-dashed border-vscode-foreground animate-ground-slide" />
			</div>
			<div className="z-4 bg-gradient-to-r from-transparent to-vscode-sideBar-background absolute top-0 right-0 bottom-0 w-10 opacity-100" />
			<div className="z-3 bg-gradient-to-l from-transparent to-vscode-sideBar-background absolute top-0 left-0 bottom-0 w-10 opacity-100" />
			<div className="bg-vscode-foreground/10 rounded-full size-10 z-1 absolute -bottom-4 animate-sun opacity-0 group-hover:opacity-100 transition-opacity duration-300 blur-[2px]" />
		</div>
	)
}

export default RooHero
