# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

- FIB personnel and administrators who manage staffing, training, investigations, and internal operations.
- Public visitors in Nerowood who want to learn about the Bureau, read public notices, or apply to join.

## Product Purpose

The FIB web application supports internal Bureau work and provides a public entry point for the fictional Federal Investigation Bureau in the Nerowood roleplay world.

## Positioning

It combines a protected operations dashboard with a public portal for applications, press releases, and public notices.

## Operating Context

Public information is available without dashboard access. Applicants can use Discord authentication to submit and track an application. FIB staff use authenticated internal tools.

## Capabilities and Constraints

- Internal capabilities include personnel, training, investigations, administration, and related workflows.
- Public capabilities include the application process, application status, press releases, and the public notice board.
- Keep internal personnel and case information out of public pages unless it is explicitly published.
- The public homepage is `/`; `/besucherportal` is a compatibility redirect to it.

## Brand Commitments

- Use the Federal Investigation Bureau (FIB) and Nerowood identities.
- This is a fictional roleplay organization, not a real-world agency.
- The homepage should share the established visitor portal presentation and existing FIB seal and banner assets.
- The user approved creating clearly labeled In-Character founding lore for the public page.

## Evidence on Hand

- Public portal implementation: `src/components/portal/visitor-portal.tsx` and `src/components/portal/public-shell.tsx`.
- Public portal styles: `src/components/portal/public-portal.css`.
- Existing FIB assets: `public/home/fib-seal.png` and `public/home/banner.png`.
- No canonical founding date or founder was found; any dates and people on the public homepage are fictional roleplay lore.

## Product Principles

- Keep internal operations private and public-facing information intentional.
- Make applications and official notices easy for visitors to find.
- Keep roleplay storytelling clearly separate from real-world claims.