"use client";
/** shadcn's Popover, on Radix, with this app's tokens instead of shadcn's theme names.
 *
 *  The structure, the exports and the `cn()` composition are shadcn's recipe; `bg-popover`, `border-border`
 *  and the animate classes are replaced by the palette the rest of MindCraft uses (panel, line, ink, dim), so
 *  the same component reads correctly in the dark and the light theme. No animation classes: this app has no
 *  tailwindcss-animate, and a class that resolves to nothing is a lie in the source.
 */
import * as React from "react";
import * as PopoverPrimitive from "@radix-ui/react-popover";
import { cn } from "@/lib/utils";

const Popover = PopoverPrimitive.Root;
const PopoverTrigger = PopoverPrimitive.Trigger;
const PopoverAnchor = PopoverPrimitive.Anchor;

const PopoverContent = React.forwardRef<
  React.ElementRef<typeof PopoverPrimitive.Content>,
  React.ComponentPropsWithoutRef<typeof PopoverPrimitive.Content>
>(({ className, align = "center", sideOffset = 6, ...props }, ref) => (
  <PopoverPrimitive.Portal>
    <PopoverPrimitive.Content
      ref={ref}
      align={align}
      sideOffset={sideOffset}
      className={cn(
        "z-50 w-72 rounded-xl border border-line bg-panel p-3 text-ink shadow-lg outline-none",
        className,
      )}
      {...props}
    />
  </PopoverPrimitive.Portal>
));
PopoverContent.displayName = PopoverPrimitive.Content.displayName;

export { Popover, PopoverTrigger, PopoverAnchor, PopoverContent };
