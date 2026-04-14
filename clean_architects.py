#!/usr/bin/env python3
"""
clean_architects.py
───────────────────
Post-processing script for nyc_skyscraperpage_buildings.csv:

  1. Splits the semicolon-joined "architect" field into individual
     columns: architect_1 … architect_5.
  2. Cleans each firm name:
       • strips trailing junk (dashes, periods, extra whitespace)
       • removes role labels (DESIGN:, ASSOCIATE:, etc.) that leaked
         through the scraper
       • removes clearly non-architect entries (constructors, notes…)
       • normalises ~60 groups of near-duplicate firm names via an alias
         table
  3. Drops the original semicolon-joined "architect" column.
"""

import csv, re
from pathlib import Path

OUT_DIR = Path(__file__).parent
IN_CSV  = OUT_DIR / "nyc_skyscraperpage_buildings.csv"
OUT_CSV = IN_CSV   # overwrite in-place


# ── Alias table ────────────────────────────────────────────────────────────────
# Maps every known variant → canonical firm name.
# Keys are the messy versions; values are the preferred form.

ALIASES = {
    # ── COOKFOX ──────────────────────────────────────────────────────────────
    "Cook + Fox":                           "COOKFOX Architects",
    "Cook + Fox Architects":                "COOKFOX Architects",
    "Cook + Fox Architects, LLP":           "COOKFOX Architects",
    "Cook+Fox":                             "COOKFOX Architects",
    "Cookfox":                              "COOKFOX Architects",
    "COOKFOX":                              "COOKFOX Architects",
    "Cookfox Architects":                   "COOKFOX Architects",

    # ── FXFOWLE / FXCollaborative ─────────────────────────────────────────────
    "FX Fowle":                             "FXFOWLE Architects",
    "FXFowle":                              "FXFOWLE Architects",
    "FXFOWLE":                              "FXFOWLE Architects",
    "FXFOWLE Architects LLP":              "FXFOWLE Architects",
    "FxFowle Architects PC":               "FXFOWLE Architects",
    "FXFowle Architects, PC":              "FXFOWLE Architects",
    "FXFOWLE Architects, PC":              "FXFOWLE Architects",
    "FXFOWLE ARCHITECTS, PC":             "FXFOWLE Architects",
    "FXFowle Architects":                  "FXFOWLE Architects",
    "FXCollaborative":                     "FXFOWLE Architects",
    "FX\u200bCollaborative":              "FXFOWLE Architects",  # zero-width space
    "FXFowle Architects PC":              "FXFOWLE Architects",

    # ── Fox & Fowle (earlier name of same firm) ───────────────────────────────
    "Fox & Fowle":                         "Fox & Fowle Architects",
    "Fox & Fowle Architects, P.C.":        "Fox & Fowle Architects",
    "Fox & Fowle Architects,P.C.":         "Fox & Fowle Architects",
    "Fox and Fowle Architects, P.C.":      "Fox & Fowle Architects",
    "Fox&Fowle":                           "Fox & Fowle Architects",

    # ── Skidmore, Owings & Merrill ────────────────────────────────────────────
    "Skidmore Owings & Merrill":           "Skidmore, Owings & Merrill LLP",
    "Skidmore Owings and Merrill LLP":     "Skidmore, Owings & Merrill LLP",
    "Skidmore, Owings & Merrill":          "Skidmore, Owings & Merrill LLP",
    "Skidmore, Owings & Merrill (New York)":        "Skidmore, Owings & Merrill LLP",
    "Skidmore, Owings & Merrill (Roger Duffy)":     "Skidmore, Owings & Merrill LLP",
    "Skidmore, Owings & Merrill LLP (David Childs)":"Skidmore, Owings & Merrill LLP",
    "Skidmore, Owings & Merrill LLP (Gordon Bunshaft)":"Skidmore, Owings & Merrill LLP",

    # ── SLCE Architects ───────────────────────────────────────────────────────
    "SLCE":                                "SLCE Architects",
    "SLCE Architects LLP":                 "SLCE Architects",

    # ── Beyer Blinder Belle ───────────────────────────────────────────────────
    "Beyer Binder Belle":                  "Beyer Blinder Belle",
    "Beyer Blinder Belle Architects & Planners LLP": "Beyer Blinder Belle",
    "Beyer, Blinder, Belle":               "Beyer Blinder Belle",

    # ── CetraRuddy ───────────────────────────────────────────────────────────
    "CentraRuddy Architecture":            "CetraRuddy",
    "Cetra/Ruddy":                         "CetraRuddy",
    "Cetra/Ruddy Inc.":                    "CetraRuddy",
    "Cetra/Ruddy, Inc.":                   "CetraRuddy",
    "CetraRuddy Architecture":             "CetraRuddy",
    "CetraRuddy, Inc.":                    "CetraRuddy",

    # ── GF55 Partners ────────────────────────────────────────────────────────
    "GF55":                                "GF55 Partners",
    "GF55 Architects":                     "GF55 Partners",
    "GF55 Architects LLP":                 "GF55 Partners",
    "GF55 Architects, LLP":                "GF55 Partners",

    # ── Gene Kaufman Architect ───────────────────────────────────────────────
    "Gene Kaufman":                        "Gene Kaufman Architect",
    "Gene Kaufman Architect (2025 addition)": "Gene Kaufman Architect",
    "Gene Kaufman Architect PC":           "Gene Kaufman Architect",
    "Gene Kaufman Architects":             "Gene Kaufman Architect",
    "Gene Kaufman, Architect, P.C.":       "Gene Kaufman Architect",

    # ── Ismael Leyva Architects ──────────────────────────────────────────────
    "Ismael Levya Architects":             "Ismael Leyva Architects",
    "smael Leyva Architects":              "Ismael Leyva Architects",
    "Ismael Leyva":                        "Ismael Leyva Architects",
    "Ismael Leyva Architects (addition)":  "Ismael Leyva Architects",
    "Ismael Leyva Architects PC":          "Ismael Leyva Architects",
    "Ismael Leyva Architects.":            "Ismael Leyva Architects",
    "Ismael Levya Architects PC":          "Ismael Leyva Architects",

    # ── Kohn Pedersen Fox Associates ─────────────────────────────────────────
    "KPF":                                 "Kohn Pedersen Fox Associates",
    "Kohn Pedersen Fox":                   "Kohn Pedersen Fox Associates",
    "Kohn Pedersen Fox Associates PC":     "Kohn Pedersen Fox Associates",

    # ── Gruzen Samton ────────────────────────────────────────────────────────
    "Gruzen & Partners":                   "Gruzen Samton",
    "Gruzen Samton Architects":            "Gruzen Samton",
    "Gruzen Samton, LLP":                  "Gruzen Samton",
    "The Gruzen Partnership":              "Gruzen Samton",
    "Gruzen Samton Steinglass Architect":  "Gruzen Samton Steinglass",
    "Gruzen Samton Steinglass (Renovation)": "Gruzen Samton Steinglass",

    # ── Handel Architects ────────────────────────────────────────────────────
    "Gary Edward Handel":                  "Handel Architects",
    "Gary Edward Handel + Associates":     "Handel Architects",
    "Gary Edward Handel Associates":       "Handel Architects",
    "Gary Handel & Associates":            "Handel Architects",
    "Handel Architects LLP":               "Handel Architects",

    # ── Schuman, Lichtenstein, Claman & Efron ────────────────────────────────
    "Schuman & Lichtenstein":              "Schuman, Lichtenstein, Claman & Efron",
    "Schuman Lichtenstein Claman and Efron":"Schuman, Lichtenstein, Claman & Efron",
    "Schuman Lichtenstein Claman Efron":   "Schuman, Lichtenstein, Claman & Efron",
    "Schuman, Lichtenstein & Claman":      "Schuman, Lichtenstein, Claman & Efron",
    "Schuman, Lichtenstein, Claman, Efron":"Schuman, Lichtenstein, Claman & Efron",

    # ── Robert A.M. Stern Architects ─────────────────────────────────────────
    "Robert A. M. Stern Architects":       "Robert A.M. Stern Architects",
    "Robert A. M. Stern Architects, LLP":  "Robert A.M. Stern Architects",
    "Robert A.M. Stern":                   "Robert A.M. Stern Architects",
    "Robert A.M. Stern Architect":         "Robert A.M. Stern Architects",
    "Robert A.M. Stern Architects LLP":    "Robert A.M. Stern Architects",
    "Robert A.M. Stern Architects, LLP":   "Robert A.M. Stern Architects",

    # ── Costas Kondylis & Partners ───────────────────────────────────────────
    "Costa Kondylis Architects":           "Costas Kondylis & Partners",
    "Costas Kondylis":                     "Costas Kondylis & Partners",
    "Costas Kondylis & Partners LLP":      "Costas Kondylis & Partners",
    "Costas Kondylis & Partners LLP Architects": "Costas Kondylis & Partners",
    "Costas Kondylis and Associates":      "Costas Kondylis & Partners",
    "Costas Kondylis and Partners":        "Costas Kondylis & Partners",
    "Costas Kondylis Architects":          "Costas Kondylis & Partners",

    # ── ODA Architecture ─────────────────────────────────────────────────────
    "ODA":                                 "ODA Architecture",
    "ODA New York":                        "ODA Architecture",
    "ODA-Architecture":                    "ODA Architecture",
    "ODA-Architecture P.C.":              "ODA Architecture",

    # ── Stephen B. Jacobs Group ──────────────────────────────────────────────
    "Stephen B. Jacobs":                   "Stephen B. Jacobs Group",
    "Stephen B. Jacobs Group P.C. Architects and Planners": "Stephen B. Jacobs Group",
    "Stephen B. Jacobs Group, P.C.":       "Stephen B. Jacobs Group",
    "Stephen B. Jacobs Group, PC":         "Stephen B. Jacobs Group",
    "Stephen B. Jacobs Groups PC":         "Stephen B. Jacobs Group",
    "Steven B. Jacobs Group Architects":   "Stephen B. Jacobs Group",
    "The Stephen B. Jacobs Group":         "Stephen B. Jacobs Group",
    "The Eggers Partnership":              "Eggers & Higgins",

    # ── Meltzer/Mandl Architects ─────────────────────────────────────────────
    "Meltzer/Mandel Architects PC":        "Meltzer/Mandl Architects",
    "Meltzer/Mandl":                       "Meltzer/Mandl Architects",
    "Meltzer/Mandl Architects PC":         "Meltzer/Mandl Architects",
    "Meltzer/Mandl Architects, P.C.":      "Meltzer/Mandl Architects",
    "Melzter/Mandl":                       "Meltzer/Mandl Architects",

    # ── Davis Brody Bond ─────────────────────────────────────────────────────
    "Davis Brody Bond & Associates, LLP.": "Davis Brody Bond",
    "Davis Brody Bond (2006 addition)":    "Davis Brody Bond",
    "Davis Brody Bond Aedas":              "Davis Brody Bond",
    "Davis Brody Bond, LLP":               "Davis Brody Bond",
    "Davis, Brody & Associates":           "Davis Brody Bond",
    "Davis, Brody & Associates (Davis Brody Bond, LLP)": "Davis Brody Bond",

    # ── SHoP Architects ──────────────────────────────────────────────────────
    "SHoP":                                "SHoP Architects",
    "SHoP Architects PC":                  "SHoP Architects",

    # ── Murphy/Jahn ──────────────────────────────────────────────────────────
    "Murphy/Jahn, Inc. Architects":        "Murphy/Jahn Architects",

    # ── Dattner Architects ───────────────────────────────────────────────────
    "Dattner":                             "Dattner Architects",
    "Richard Dattner & Associates":        "Dattner Architects",
    "Richard Dattner & Partners":          "Dattner Architects",

    # ── Michael Graves ───────────────────────────────────────────────────────
    "Michael Graves and Associates":       "Michael Graves & Associates",
    "Michael Graves Architecture":         "Michael Graves & Associates",

    # ── H. Thomas O'Hara ─────────────────────────────────────────────────────
    "H. Thomas O\u2019Hara Architect":    "H. Thomas O'Hara Architects",
    "H. Thomas O\u2019Hara Architects":   "H. Thomas O'Hara Architects",
    "H. Thomas O'Hara":                   "H. Thomas O'Hara Architects",
    "H. Thomas O'Hara, Architect":        "H. Thomas O'Hara Architects",
    "H. Thomas O'Hara.":                  "H. Thomas O'Hara Architects",
    "H. Thomas O'Hara Architect":         "H. Thomas O'Hara Architects",
    "HTO Architect":                       "H. Thomas O'Hara Architects",
    "Thomas O'Hara":                       "H. Thomas O'Hara Architects",
    "Thomas O'Hara (renovation)":          "H. Thomas O'Hara Architects",

    # ── Bjarke Ingels Group ──────────────────────────────────────────────────
    "BIG":                                 "Bjarke Ingels Group",

    # ── OMA ──────────────────────────────────────────────────────────────────
    "Office for Metropolitan Architecture": "OMA",

    # ── Ateliers Jean Nouvel ─────────────────────────────────────────────────
    "Atelier Jean Nouvel":                 "Ateliers Jean Nouvel",

    # ── Pelli Clarke Pelli ───────────────────────────────────────────────────
    "Pelli Clarke & Partners":             "Pelli Clarke Pelli Architects",
    "Pelli Clarke Pelli":                  "Pelli Clarke Pelli Architects",

    # ── Polshek Partnership ──────────────────────────────────────────────────
    "Polshek Partnership":                 "Polshek Partnership Architects",
    "Polshek Partnership Architects, LLP": "Polshek Partnership Architects",

    # ── DXA Studio ───────────────────────────────────────────────────────────
    "DXA Studio Architecture":             "DXA Studio",
    "DXA studio Architecture PLLC":        "DXA Studio",
    "DXA Studios":                         "DXA Studio",

    # ── Perkins Eastman ──────────────────────────────────────────────────────
    "Perkins Eastman Architects":          "Perkins Eastman",
    "Perkins Eastman Architects P.C.":     "Perkins Eastman",
    "Perkins Eastman Architects PC":       "Perkins Eastman",
    "Perkins Eastman PC":                  "Perkins Eastman",

    # ── Stonehill & Taylor ───────────────────────────────────────────────────
    "Stonehill Taylor":                    "Stonehill & Taylor",
    "Stonehill & Taylor Architects":       "Stonehill & Taylor",

    # ── Greenberg Farrow ─────────────────────────────────────────────────────
    "GreenbergFarrow":                     "Greenberg Farrow",

    # ── Richard Meier & Partners ─────────────────────────────────────────────
    "Richard Meier":                       "Richard Meier & Partners",
    "Richard Meier & Partners Architects LLP": "Richard Meier & Partners",
    "Richard Meier & Partners, Architects LLP": "Richard Meier & Partners",

    # ── Gerner Kronick + Valcarcel ───────────────────────────────────────────
    "Gerner Kronick + Valcarel":           "Gerner Kronick + Valcarcel, Architects, PC",
    "Gerner Kronick+Valcarel Architects":  "Gerner Kronick + Valcarcel, Architects, PC",
    "Gerner, Kronick & Valcarel":          "Gerner Kronick + Valcarcel, Architects, PC",
    "Gerner, Kronick + Valcarcel, Architects": "Gerner Kronick + Valcarcel, Architects, PC",
    "Gerner, Kronick + Valcarcel, Architects, PC": "Gerner Kronick + Valcarcel, Architects, PC",
    "GKV Architects":                      "Gerner Kronick + Valcarcel, Architects, PC",

    # ── BKSK Architects ──────────────────────────────────────────────────────
    "BKSK":                                "BKSK Architects",

    # ── Cooper Robertson ─────────────────────────────────────────────────────
    "Cooper Roberston & Partners":         "Cooper Robertson & Partners",
    "Cooper Robertson":                    "Cooper Robertson & Partners",

    # ── Avinash K. Malhotra ──────────────────────────────────────────────────
    "Avinash Malhorta Architects":         "Avinash K. Malhotra Architects",
    "Avinash K. Malhotra":                 "Avinash K. Malhotra Architects",

    # ── Michael Kang ─────────────────────────────────────────────────────────
    "Michael Kang":                        "Michael Kang Architect",
    "Michael Kang Architecture PLLC":      "Michael Kang Architect",
    "Michael Kang Associates":             "Michael Kang Architect",

    # ── Philip Johnson ───────────────────────────────────────────────────────
    "Philip Johnson/Alan Ritchie":         "Philip Johnson/Alan Ritchie Architects",
    "Philip Johnson / Alan Ritchie Architects": "Philip Johnson/Alan Ritchie Architects",

    # ── Aufgang & Subotovsky ─────────────────────────────────────────────────
    "Aufgang & Sobotovsky Architecture & Planning": "Aufgang & Subotovsky Architecture & Planning",
    "Aufgang + Subotovsky Architecture & Planning": "Aufgang & Subotovsky Architecture & Planning",

    # ── George F. Pelham Jr. ─────────────────────────────────────────────────
    "George F. Pelham Jr":                 "George F. Pelham Jr.",
    "George F. Pelham, Jr":               "George F. Pelham Jr.",
    "George F. Pelham, Jr.":              "George F. Pelham Jr.",

    # ── Curtis + Ginsberg ────────────────────────────────────────────────────
    "Curtis + Ginberg Architects LLP":     "Curtis + Ginsberg Architects LLP",
    "Curtis + Ginsberg Architects":        "Curtis + Ginsberg Architects LLP",

    # ── H. Craig Severance ───────────────────────────────────────────────────
    "H Craig Severance":                   "H. Craig Severance",

    # ── Harrison & Abramovitz ────────────────────────────────────────────────
    "Harrison & Abramowitz":               "Harrison & Abramovitz",

    # ── McKim, Mead & White ──────────────────────────────────────────────────
    "McKim Mead and White":                "McKim, Mead & White",
    "McKim, Meade and White":              "McKim, Mead & White",

    # ── Carrere & Hastings ───────────────────────────────────────────────────
    "Carèrre & Hastings":                  "Carrere & Hastings",

    # ── Dencityworks ─────────────────────────────────────────────────────────
    "dencityworks":                        "Dencityworks",

    # ── Philip Birnbaum ──────────────────────────────────────────────────────
    "Philp Birnbaum & Associates":         "Philip Birnbaum & Associates",

    # ── Herman Jessor ────────────────────────────────────────────────────────
    "Herman Jessor.":                      "Herman Jessor",

    # ── Thomas Juul-Hansen ───────────────────────────────────────────────────
    "Thomas Juul-Hansen, llc":             "Thomas Juul-Hansen",

    # ── Emery Roth ───────────────────────────────────────────────────────────
    "Emery Roth &  Irving Margon":         "Emery Roth & Irving Margon",   # double space

    # ── Carson Lundin & Shaw ─────────────────────────────────────────────────
    "Carson Luidin & Shaw":                "Carson Lundin & Shaw",
    "Carson Lundin and Shaw":              "Carson Lundin & Shaw",
    "Carson, Lundin and Shaw":             "Carson Lundin & Shaw",

    # ── Warren & Wetmore ─────────────────────────────────────────────────────
    "Warren and Wetmore":                  "Warren & Wetmore",

    # ── Brennan Beer Gorman ──────────────────────────────────────────────────
    "Brennan Beer Gorman / Architects":    "Brennan Beer Gorman Architects",

    # ── Ennead Architects ────────────────────────────────────────────────────
    "Ennead Architects, LLP":              "Ennead Architects",

    # ── Danois Architects ────────────────────────────────────────────────────
    "Danois Architects PC":                "Danois Architects",

    # ── Frank Williams ───────────────────────────────────────────────────────
    "Frank Williams and Associates.":      "Frank Williams & Associates",

    # ── S9 Architecture ──────────────────────────────────────────────────────
    "S9Architecture":                      "S9 Architecture",

    # ── Scarano ──────────────────────────────────────────────────────────────
    "Scarano & Associates Architects":     "Scarano & Associates",

    # ── Magnusson Architecture ───────────────────────────────────────────────
    "Magnusson Architecture & Planning, PC": "Magnusson Architecture & Planning PC",

    # ── Mancini Duffy ────────────────────────────────────────────────────────
    "Swanke Hayden Connell Architects":    "Swanke Hayden Connell",

    # ── Cesar Pelli ──────────────────────────────────────────────────────────
    "Cesar Pelli & Associates":            "Cesar Pelli & Associates Architects",

    # ── Rafael Viñoly ────────────────────────────────────────────────────────
    "Rafael Vinoly":                       "Rafael Viñoly Architects",
    "Rafael Vinoly Architects":            "Rafael Viñoly Architects",

    # ── Isaac & Stern ────────────────────────────────────────────────────────
    "Issac|Stern":                         "Isaac & Stern Architects",
    "Isaac and Stern Architects":          "Isaac & Stern Architects",

    # ── Kahn & Jacobs ────────────────────────────────────────────────────────
    "Kahan & Jacobs":                      "Kahn & Jacobs",
    "Kahn & Jacobs Architect: Paul Resnick": "Kahn & Jacobs",

    # ── Abramovitz variants ──────────────────────────────────────────────────
    "Harrison Abramovitz and Abbe":        "Harrison & Abramovitz",
    "Harrison Abramovitz & Harris":        "Harrison, Abramovitz & Harris",
    "Harrison & Abramovitz":               "Harrison & Abramovitz",

    # ── Edward Larrabee Barnes ───────────────────────────────────────────────
    "Edward Larrabee Barnes & Associates": "Edward Larrabee Barnes Associates",

    # ── ND Architecture ──────────────────────────────────────────────────────
    "ND Architecture & Design P.C.":       "ND Architecture & Design PC",
    "ND Architecture & Design":            "ND Architecture & Design PC",

    # ── H3 Hardy ─────────────────────────────────────────────────────────────
    "H3 Hardy Collaboration":              "H3Hardy Collaboration",

    # ── George and Edward Blum ───────────────────────────────────────────────
    "George and Edward Blum":              "George & Edward Blum",

    # ── Horace Ginsbern ──────────────────────────────────────────────────────
    "Horace Ginsbern & Associates":        "Horace Ginsberg & Associates",

    # ── Issac|Stern (already handled above) ──────────────────────────────────

    # ── Shreve Lamb & Harmon ─────────────────────────────────────────────────
    "Shreve Lamb and Harmon Associates":   "Shreve, Lamb & Harmon Associates",

    # ── York & Sawyer ─────────────────────────────────────────────────────────
    "York and Sawyer":                     "York & Sawyer",

    # ── Trowbridge & Livingston ──────────────────────────────────────────────
    "Trowbridge and Livingston":           "Trowbridge & Livingston",

    # ── H. Herbert Lilien ────────────────────────────────────────────────────
    "H. Herbert & Clarence Lillien":       "H. Herbert & Clarence Lilien",

    # ── Gehry ────────────────────────────────────────────────────────────────
    "Gehry & Partners":                    "Gehry Partners, LLP",

    # ── Hillier Architecture ─────────────────────────────────────────────────
    "The Hillier Group":                   "Hillier Architecture",

    # ── Rosario Candela ──────────────────────────────────────────────────────
    # No duplicates found — keep as is

    # ── Perkins + Will ───────────────────────────────────────────────────────
    "Perkins+Will":                        "Perkins + Will",

    # ── D+DG Architecture ────────────────────────────────────────────────────
    "D+DG Architecture, P.C":             "D+DG Architecture",

    # ── Schultze & Weaver ────────────────────────────────────────────────────
    "Schultze and Weaver":                 "Schultze & Weaver",

    # ── Prefix consolidations (shorter → longer canonical) ────────────────────
    "Edward Durell Stone":                 "Edward Durell Stone & Associates",
    "Ely Jacques Kahn":                    "Ely Jacques Kahn Architects",
    "Fischer + Makooi Architects":         "Fischer + Makooi Architects PLLC",
    "Fogarty Finger":                      "Fogarty Finger Architects",
    "Fox & Fowle Architects, P.C":         "Fox & Fowle Architects",
    "Fox & Fowle Architects,P.C":          "Fox & Fowle Architects",
    "Frank Williams and Associates":       "Frank Williams & Associates",
    "Garrett Gourlay Architect":           "Garrett Gourlay Architect PLLC",
    "Gensler (2008)":                      "Gensler",
    "Gensler Associates":                  "Gensler",
    "Goldstein Hill & West":               "Goldstein Hill & West Architects",
    "Goldstein Hill & West Architects, LLP": "Goldstein Hill & West Architects",
    "Hardy Holzman Pfeiffer":              "Hardy Holzman Pfeiffer Associates",
    "Herzog & de Meuron Architekten AG":   "Herzog & de Meuron",
    "Hill West":                           "Hill West Architects",
    "Hill West Architects LLP":            "Hill West Architects",
    "Holton & George":                     "Holton & George Architect",
    "Hugo S. Subotovsky":                  "Hugo Subotovsky",
    "Hugo S. Subotovsky A.I.A., Architects LLC": "Hugo Subotovsky",
    "Ira J. Benlevi A.I.A":               "Ira J. Benlevi",
    "John Fotiadis":                       "John Fotiadis Architect PLLC",
    "Jung Wor Chin":                       "Jung Wor Chin Architect",
    "Kao Hwa Lee Architects PC":           "Kao Hwa Lee Architects",
    "Karl Fischer":                        "Karl Fischer Architect",
    "Marvel":                              "Marvel Architects",
    "Meltzer/Mandl Architects, P.C":       "Meltzer/Mandl Architects",
    "Mitchell/Giurgola":                   "Mitchell/Giurgola Architects",
    "Morris Adjmi":                        "Morris Adjmi Architects",
    "Othmar H. Amman":                     "Othmar H. Ammann",
    "Pei Cobb Freed":                      "Pei Cobb Freed & Partners",
    "Pei Cobb Freed & Partners Architects LLP": "Pei Cobb Freed & Partners",
    "Peter Poon":                          "Peter Poon Architects",
    "Peter Poon Architect":                "Peter Poon Architects",
    "Peter T.F. Poon Architects, PC":      "Peter T.F. Poon Architects",
    "Philip Birnbaum":                     "Philip Birnbaum & Associates",
    "Platt Byard Dovell White":            "Platt Byard Dovell White Architects LLP",
    "Raymond Chan Architect":              "Raymond Chan Architects",
    "Rogers Marvel":                       "Rogers Marvel Architects",
    "Studio V":                            "Studio V Architecture",
    "Vijay Kale":                          "Vijay Kale Architects",
    "VOA Associates (Lucien Lagrange)":    "VOA Associates",
    "Zproekt":                             "Zproekt Architecture",
    "Bernheimer Architecture":             "Bernheimer Architecture PLLC",
    "Corporate Design of America, P.C":    "Corporate Design of America",
    "Fogarty Finger Architects":           "Fogarty Finger Architects",  # already canonical
    "Stephen B. Jacobs Group, P.C":        "Stephen B. Jacobs Group",
    "Davis Brody Bond & Associates, LLP":  "Davis Brody Bond",
    "CetraRuddy, Inc":                     "CetraRuddy",
    "Perkins Eastman Architects P.C":      "Perkins Eastman",
    "Sydness Architects, PC":              "Sydness Architects",
    "Schuman, Lichtenstein, Claman & Efron / Hillier Architecture": "Schuman, Lichtenstein, Claman & Efron",
    "Frank Williams":                      "Frank Williams & Associates",
    "Goldwin Starrett":                    "Goldwin Starrett & Van Vleck",
    "George B. Post":                      "George B. Post & Sons",
    "Ennead Architects, LLP":              "Ennead Architects",

    # ── J.E.R. Carpenter (normalise spacing / missing dots) ─────────────────
    "J. E. R. Carpenter":                  "J.E.R. Carpenter",
    "JER Carpenter":                       "J.E.R. Carpenter",

    # ── Skidmore, Owings & Merrill ("and" variant) ────────────────────────
    "Skidmore, Owings, and Merrill":       "Skidmore, Owings & Merrill LLP",

    # ── I.M. Pei (spacing normalisation) ─────────────────────────────────
    "I. M. Pei":                           "I.M. Pei",

    # ── Goldstein Hill & West comma variant ──────────────────────────────
    "Goldstein, Hill & West Architects":   "Hill West Architects",

    # ── Wallace Harrison (add middle initial) ─────────────────────────────
    "Wallace Harrison":                    "Wallace K. Harrison",

    # ── Last-name-first format fixes (scraped from Wikipedia infoboxes) ──
    "Conable, George W":                   "George W. Conable",
    "Huberty, Ulrich J":                   "Ulrich J. Huberty",
    "Morris, Montrose W":                  "Montrose W. Morris",

    # ── James Carpenter Design (truncated firm name) ──────────────────────────
    "James Carpenter Design":              "James Carpenter Design Associates",

    # ── SLCE / Schuman, Lichtenstein, Claman & Efron ──────────────────────────
    "Schuman, Lichtenstein, Claman & Efron":       "SLCE Architects",
    "Schuman, Lichtenstein, Claman & Efron -":     "SLCE Architects",
    "Schuman, Lichtenstein, Claman, Efron":        "SLCE Architects",
    "Schuman, Lichstein, Claman & Efron":          "SLCE Architects",
    "Schuman Lichtenstein Claman Efron":           "SLCE Architects",
    "Schuman Lichtenstein Claman and Efron":       "SLCE Architects",
    "Schuman, Lichtenstein & Claman":             "SLCE Architects",
    "Schuman & Lichtenstein":                     "SLCE Architects",

    # ── Fox & Fowle → FXFOWLE ────────────────────────────────────────────────
    "Fox & Fowle Architects":              "FXFOWLE Architects",
    "Fox & Fowle Architects, P.C.":        "FXFOWLE Architects",
    "Fox & Fowle Architects,P.C.":         "FXFOWLE Architects",
    "Fox & Fowle Architects, P.C":         "FXFOWLE Architects",
    "Fox & Fowle":                         "FXFOWLE Architects",
    "Fox&Fowle":                           "FXFOWLE Architects",
    "Fox and Fowle Architects, P.C.":      "FXFOWLE Architects",

    # ── Gene Kaufman ──────────────────────────────────────────────────────────
    "Gene Kaufman, Architect, P.C":        "Gene Kaufman Architect",
    "Gene Kaufman, Architect":             "Gene Kaufman Architect",

    # ── Scarano ───────────────────────────────────────────────────────────────
    "Scarano Architect":                   "Scarano & Associates",
    "Scarano Architect PLLC":              "Scarano & Associates",
    "Scarano Architects":                  "Scarano & Associates",

    # ── Polshek Partnership ───────────────────────────────────────────────────
    "Polshek Partnership Architects, LLP": "Polshek Partnership Architects",

    # ── Gwathmey Siegel ───────────────────────────────────────────────────────
    "Gwathmey, Siegel & Associates":       "Gwathmey Siegel & Associates",

    # ── Frederick G. Frost Jr. ────────────────────────────────────────────────
    "Frederick G. Frost, Jr. & Associates": "Frederick G. Frost Jr. & Associates",

    # ── and vs & variants ─────────────────────────────────────────────────────
    "Cross and Cross":                     "Cross & Cross",
    "Ludlow and Peabody":                  "Ludlow & Peabody",
    "Sloan and Robertson":                 "Sloan & Robertson",
    "James McCullar and Associates":       "James McCullar & Associates",
    "Halsey, McCormack and Helmer":        "Halsey, McCormack & Helmer",
    "Sugarman and Berger":                 "Sugarman & Berger",
    "Voorhees, Gmelin and Walker":         "Voorhees, Gmelin & Walker",
    "Pomerance and Breines":               "Pomerance & Breines",

    # ── HOK (Hellmuth, Obata & Kassabaum) ────────────────────────────────────
    "Hellmuth Obata & Kassabaum":          "Hellmuth, Obata & Kassabaum",
    "Hellmuth, Obata + Kassabaum":         "Hellmuth, Obata & Kassabaum",
    "HOK":                                 "Hellmuth, Obata & Kassabaum",
    "HOK Sport":                           "Hellmuth, Obata & Kassabaum",

    # ── Foster + Partners ─────────────────────────────────────────────────────
    "Foster & Partners":                   "Foster + Partners",

    # ── AAI Architects ────────────────────────────────────────────────────────
    "AAI Architects, P.C":                 "AAI Architects PC",

    # ── Van J. Brody ──────────────────────────────────────────────────────────
    "Van Brody Architects":                "Van J. Brody Architects",

    # ── Hugo Subotovsky ───────────────────────────────────────────────────────
    "Subotovsky AIA":                      "Hugo Subotovsky",

    # ── Peter Poon ────────────────────────────────────────────────────────────
    "Peter T.F. Poon Architects":          "Peter Poon Architects",
    "Peter T.F. Poon Architects, PC":      "Peter Poon Architects",
    "Peter F. Poon":                       "Peter Poon Architects",

    # ── Nobutaka Ashihara ────────────────────────────────────────────────────
    "Nobutaka Ashihara Architect":         "Nobutaka Ashihara Associates",

    # ── Pomerance & Breines (misspelling) ────────────────────────────────────
    "Pommerance & Brienes":                "Pomerance & Breines",

    # ── Lin + Associates ─────────────────────────────────────────────────────
    "Lin & Associates Architect":          "Lin + Associates Architects, PC",

    # ── Gary Silver ──────────────────────────────────────────────────────────
    "Gary H. Silver":                      "Gary Silver Architects",

    # ── Gerald J. Caliendo ───────────────────────────────────────────────────
    "Gerald J. Caliendo RA PC":            "Gerald J. Caliendo Architects",

    # ── Alexander Gorlin (typo fix) ───────────────────────────────────────────
    "Alexander Gorin Architects LLC":      "Alexander Gorlin Architects LLC",

    # ── William Tabler ───────────────────────────────────────────────────────
    "William B. Tabler":                   "William Tabler",

    # ── Rawlings Architects ──────────────────────────────────────────────────
    "Ed Rawlings":                         "Rawlings Architects, P.C",

    # ── Atelier Christian de Portzamparc ─────────────────────────────────────
    "Christian Portzamparc":               "Atelier Christian de Portzamparc",

    # ── Platt Byard Dovell ───────────────────────────────────────────────────
    "Platt Byard Dovell & White":          "Platt Byard Dovell White Architects LLP",

    # ── Sandy & Babcock International = SB Architects (earlier name) ────────────
    "Sandy & Babcock International":       "SB Architects",

    # ── I.M. Pei → Pei Cobb Freed (same firm, renamed when partners elevated) ─
    "I.M. Pei & Partners":                 "Pei Cobb Freed & Partners",
    "Pei Cobb Freed & Partners Architects": "Pei Cobb Freed & Partners",

    # ── Rogers Marvel → Marvel (firm fully rebranded after Rogers departed) ───
    "Rogers Marvel Architects":            "Marvel Architects",

    # ── Goldstein Hill & West → Hill West (rebranded after Goldstein departed)
    "Goldstein Hill & West Architects":    "Hill West Architects",

    # ── Typo / suffix fixes ───────────────────────────────────────────────────
    "Boak & Reed":                         "Boak & Raad",
    "Brennan Beer Gorman":                 "Brennan Beer Gorman Architects",
    "Morris Adjimi Architects":            "Morris Adjmi Architects",

    # ── Name / abbreviation / punctuation normalisation ───────────────────────
    "Gene Kaufman, Architect":             "Gene Kaufman Architect",
    "Othmar Ammann":                       "Othmar H. Ammann",
    "HW Corbett":                          "Harvey Wiley Corbett",
    "Robert Henderson Robertson":          "Robert H. Robertson",
    "Willhauer Shape and Bready":          "Willauer, Shape & Bready",
    "Fumihiko Maki":                       "Maki & Associates",
    "Kiss+Cathcart":                       "Kiss + Cathcart Architects",
    "D.H. Burnham & Company":              "Daniel H. Burnham & Company",
    "Adamson Associates":                  "Adamson Associates International",
    "Irwin Chanin":                        "Offices of Irwin S. Chanin",
}


# ── Invalid entry patterns ────────────────────────────────────────────────────
# Entries matching any of these are discarded entirely.

INVALID_EXACT = {
    # Role labels that leaked through the scraper
    "ASSOCIATE:", "associate:", "DESIGN:", "CONSULTING:", "EXECUTIVE:",
    "RECORD:", "ASSOCIATE", "DESIGN", "CONSULTING", "EXECUTIVE", "RECORD",
    # Clearly non-architect strings
    "v", "P.C. Architect", "Concrete", "Flank", "Builtd", "Strauss",
    "Loading Dock 5", "Anno Mundi 2928", "AIM Consultants.",
    "New York City Department of Sanitation", "Forum Engineering",
    "Fackner-Coates Construction Company", "3D/International",
}

INVALID_PREFIX = (
    "Constructor:", "Constructors:", "Engineer:", "Engineers:",
    "Incorporation:", "Investor:", "Others:", "Proposition:",
    "A set-backed", "associate:", "ASSOCIATE:", "DESIGN:", "RECORD:",
    "CONSULTING:", "EXECUTIVE:", "Kahn & Jacobs Architect:",
    "Paul Resnick Architect:", "Sugarman & Berger Architect:",
    "Hartman-Cox Architects, Schuman",   # combined entry — keep first firm
)


# ── Legal-entity suffix regex (module-level for reuse) ───────────────────────
# Matches ", PLLC"  " LLC"  " LLP"  ", P.C."  " PC"  ", Inc."  " AIA"  " Ltd"
_LEGAL = re.compile(
    r",?\s+(?:PLLC|LLC|LLP|P\.C\.?|PC|P\.A\.?|AIA|FAIA|ASLA|RA"
    r"|Inc\.?|Corp\.?|Ltd\.?)\s*$",
    re.I,
)

def _strip_legal(name: str) -> str:
    """Strip trailing legal-entity / credential suffixes, looping until stable."""
    prev = None
    while name != prev:
        prev = name
        name = _LEGAL.sub("", name).strip()
    return name


# ── Core cleaning function ────────────────────────────────────────────────────

def clean_firm(name: str):
    """
    Clean a single architect firm name.
    Returns the canonical name, or None if the entry should be discarded.
    """
    name = name.strip()
    if not name:
        return None

    # Check alias on raw input first (catches keys with trailing periods etc.)
    # Follow the chain to handle A→B→C multi-hop aliases.
    if name in ALIASES:
        seen = {name}
        result = ALIASES[name]
        while result in ALIASES and result not in seen:
            seen.add(result)
            result = ALIASES[result]
        return _strip_legal(result)

    # Discard exact matches
    if name in INVALID_EXACT:
        return None

    # Discard entries starting with known invalid prefixes
    for prefix in INVALID_PREFIX:
        if name.lower().startswith(prefix.lower()):
            return None

    # Strip parenthetical project notes: "(Renovation)", "(2008 addition)", etc.
    name = re.sub(r"\s*\([^)]*\)\s*$", "", name)

    # Strip trailing period, trailing dash, extra whitespace first so the
    # legal-suffix regex can reach the suffix (e.g. "LLP -" → "LLP").
    name = re.sub(r"\s*-\s*$", "", name)          # trailing " -"
    name = re.sub(r"\.\s*$", "", name)             # trailing "."
    name = re.sub(r"\s{2,}", " ", name)            # double spaces
    name = name.strip()

    # Strip trailing legal-entity / credential suffixes.
    # Loop handles stacked suffixes e.g. "Architects, P.C., AIA".
    name = _strip_legal(name)

    # Re-strip trailing junk that may have been exposed after suffix removal.
    name = re.sub(r"\s*-\s*$", "", name)
    name = re.sub(r"\.\s*$", "", name)
    name = name.strip()

    # Check alias again on cleaned name, following chain.
    if name in ALIASES:
        seen = {name}
        result = ALIASES[name]
        while result in ALIASES and result not in seen:
            seen.add(result)
            result = ALIASES[result]
        name = _strip_legal(result)

    return name or None


# ── Known multi-firm combined strings ────────────────────────────────────────
# Maps a raw combined-firm string → ordered list of individual firm names.
# Each component is still run through clean_firm() for alias / suffix cleanup.

SPLITS: dict[str, list[str]] = {
    # ── Oceana Towers (SB Architects / SLCE) ──────────────────────────────────
    "SB Architects and Schuman, Lichtenstein, Claman & Efron":
        ["SB Architects", "SLCE Architects"],
    "SB Architects and Schuman, Lichstein, Claman & Efron":
        ["SB Architects", "SLCE Architects"],
    "SB Architects and Schuman, Lichtenstein, Claman, Efron":
        ["SB Architects", "SLCE Architects"],

    # ── The Verdesian ─────────────────────────────────────────────────────────
    "Schuman, Lichtenstein, Claman & Efron, Cesar Pelli & Associates Architects":
        ["SLCE Architects", "Cesar Pelli & Associates Architects"],

    # ── Ambulatory Care Building ──────────────────────────────────────────────
    "Polshek Partnership Architects, LLP / Ballinger":
        ["Polshek Partnership Architects", "Ballinger"],

    # ── OCME Forensics Lab ────────────────────────────────────────────────────
    "Perkins Eastman Architects P.C. / Larsen Shein Ginsberg Snyder, LLP Architects":
        ["Perkins Eastman", "Larsen Shein Ginsberg Snyder"],

    # ── Columbia NW Corner Building ───────────────────────────────────────────
    "Rafael Moneo, Davis Brody Bond Aedas and Moneo Brock Studio":
        ["Rafael Moneo", "Davis Brody Bond", "Moneo Brock Studio"],

    # ── 110 Livingston Street ─────────────────────────────────────────────────
    "Beyer, Blinder, Belle and Ismael Leyva":
        ["Beyer Blinder Belle", "Ismael Leyva Architects"],

    # ── Barclays Center ───────────────────────────────────────────────────────
    "Ellerbe Beckett and SHoP Architects":
        ["Ellerbe Beckett", "SHoP Architects"],

    # ── Tracey Towers ─────────────────────────────────────────────────────────
    "Paul Rudolph and Jerald L. Karlan":
        ["Paul Rudolph", "Jerald L. Karlan"],

    # ── Riverside Church ──────────────────────────────────────────────────────
    "Henry C. Pelton and Allen & Collens":
        ["Henry C. Pelton", "Allen & Collens"],

    # ── Bronx County Courthouse ───────────────────────────────────────────────
    "Joseph H. Freedlander and Max L. Hausle":
        ["Joseph H. Freedlander", "Max L. Hausle"],

    # ── Wikipedia-sourced combined entries (newly added via find_missing_architects)
    "Hugh Stubbins and Emery Roth & Sons":
        ["Hugh Stubbins", "Emery Roth & Sons"],
    "H. Douglas Ives and Sloan & Robertson":
        ["H. Douglas Ives", "Sloan & Robertson"],
    "H. Douglas Ives, with the staff of the Fred F. French Company":
        ["H. Douglas Ives"],
    "David Kenneth Specter, Philip Birnbaum":
        ["David Kenneth Specter", "Philip Birnbaum"],
    "Der Scutt, Michael Schimenti":
        ["Der Scutt", "Michael Schimenti"],
    "Richard Meier, Christian de Portzamparc":
        ["Richard Meier", "Christian Portzamparc"],
    "Joseph Wolf and Janes & Leo":
        ["Joseph Wolf", "Janes & Leo"],
    "Charles F. Moyer Company and Bark & Djorup":
        ["Charles F. Moyer Company", "Bark & Djorup"],
    "Pleasants Pennington and Albert W. Lewis":
        ["Pleasants Pennington", "Albert W. Lewis"],
    "J.E.R. Carpenter, Mott B. Schmidt":
        ["J.E.R. Carpenter", "Mott B. Schmidt"],
    "Sylvan Bien and Harry M. Prince":
        ["Sylvan Bien", "Harry M. Prince"],
    "John M. Kokkins and Stephen C. Lyras":
        ["John M. Kokkins", "Stephen C. Lyras"],
    "Frederick Law Olmsted (1822\u20131903), Calvert Vaux":
        ["Frederick Law Olmsted", "Calvert Vaux"],
    "Eugène Jost, decor Marcel de Chollet":
        ["Eugène Jost"],
    "ZGF (Zimmer Gunsul Frasca) Dewberry":
        ["ZGF Architects", "Dewberry"],

    # ── Gruzen Samton + SLCE combined credit ──────────────────────────────────
    "Gruzen Samton, LLP , Schuman, Lichtenstein, Claman & Efron":
        ["Gruzen Samton", "SLCE Architects"],

    # ── Perkins Eastman + Zapata ──────────────────────────────────────────────
    "Perkins Eastman Architects PC, Carlos Zapata Studio":
        ["Perkins Eastman", "Carlos Zapata Studio"],

    # ── Costas Kondylis + Philip Johnson ──────────────────────────────────────
    "Costas Kondylis & Partners, Philip Johnson":
        ["Costas Kondylis & Partners", "Philip Johnson"],

    # ── Robert A.M. Stern + Ismael Leyva ──────────────────────────────────────
    "Robert A.M. Stern, Ismael Leyva Architects":
        ["Robert A.M. Stern Architects", "Ismael Leyva Architects"],
}

# Separators that unambiguously indicate two firms (space required on both sides
# so that "Murphy/Jahn" and "Mitchell/Giurgola" are NOT split).
_MULTI_SEP = re.compile(r" / | \| ")


def split_and_clean(architect_field: str) -> list[str]:
    """
    Split semicolon-joined field, clean each part, deduplicate, return list.

    Each semicolon-delimited part is further expanded if it matches a known
    multi-firm entry (SPLITS) or contains an unambiguous firm separator (' / '
    or ' | ').
    """
    if not architect_field.strip():
        return []

    raw_parts = [p.strip() for p in architect_field.split(";") if p.strip()]

    # Expand any part that encodes multiple firms into individual names
    expanded: list[str] = []
    for part in raw_parts:
        if part in SPLITS:
            expanded.extend(SPLITS[part])
        elif _MULTI_SEP.search(part):
            expanded.extend(s.strip() for s in _MULTI_SEP.split(part) if s.strip())
        else:
            expanded.append(part)

    seen: list[str] = []
    for part in expanded:
        cleaned = clean_firm(part)
        if cleaned and cleaned not in seen:
            seen.append(cleaned)
    return seen


# ── Main ──────────────────────────────────────────────────────────────────────

def main():
    print("=" * 60)
    print("Clean & Split Architect Names")
    print("=" * 60)

    with open(IN_CSV, newline="", encoding="utf-8") as f:
        reader = csv.DictReader(f)
        original_fieldnames = reader.fieldnames or []
        rows = list(reader)

    print(f"Loaded {len(rows):,} buildings")

    # Support both: initial run (has "architect" column) and re-run (has architect_1…N)
    has_joined = "architect" in original_fieldnames
    existing_arch_cols = [c for c in original_fieldnames if c.startswith("architect_")]

    if has_joined:
        # First run: split "architect" into architect_1…N
        max_archs = max(
            (len(split_and_clean(r.get("architect", ""))) for r in rows),
            default=1,
        )
        arch_cols = [f"architect_{i}" for i in range(1, max_archs + 1)]
        new_fieldnames = []
        for fn in original_fieldnames:
            if fn == "architect":
                new_fieldnames.extend(arch_cols)
            else:
                new_fieldnames.append(fn)
    else:
        # Re-run: read from existing architect_N columns
        arch_cols = existing_arch_cols or ["architect_1"]
        # Determine if we need more columns after cleaning
        max_archs = max(
            (len(split_and_clean(";".join(
                r.get(c, "") for c in arch_cols if r.get(c, "")
            ))) for r in rows),
            default=1,
        )
        if max_archs > len(arch_cols):
            arch_cols = [f"architect_{i}" for i in range(1, max_archs + 1)]
        new_fieldnames = []
        arch_col_set = set(existing_arch_cols)
        inserted = False
        for fn in original_fieldnames:
            if fn in arch_col_set and not inserted:
                new_fieldnames.extend(arch_cols)
                inserted = True
            elif fn not in arch_col_set:
                new_fieldnames.append(fn)
        if not inserted:
            new_fieldnames.extend(arch_cols)

    print(f"Architect columns: {arch_cols}")

    total_aliased = 0
    total_discarded = 0
    multi_count = 0
    total_with_data = 0

    updated_rows = []
    for r in rows:
        if has_joined:
            raw_combined = r.get("architect", "")
        else:
            raw_combined = ";".join(
                r.get(c, "") for c in existing_arch_cols if r.get(c, "")
            )

        raw_parts = [p.strip() for p in raw_combined.split(";") if p.strip()]
        firms = split_and_clean(raw_combined)

        total_discarded += max(0, len(raw_parts) - len(firms))
        for orig, canon in zip(raw_parts, firms):
            if orig != canon:
                total_aliased += 1
        if len(firms) > 1:
            multi_count += 1
        if firms:
            total_with_data += 1

        new_row = {k: v for k, v in r.items()
                   if k != "architect" and k not in set(existing_arch_cols)}
        for i, col in enumerate(arch_cols):
            new_row[col] = firms[i] if i < len(firms) else ""
        updated_rows.append(new_row)

    with open(OUT_CSV, "w", newline="", encoding="utf-8") as f:
        writer = csv.DictWriter(f, fieldnames=new_fieldnames, extrasaction="ignore")
        writer.writeheader()
        writer.writerows(updated_rows)

    print(f"Buildings with architect data : {total_with_data:,}")
    print(f"Buildings with multiple firms : {multi_count:,}")
    print(f"Names aliased/normalised      : {total_aliased:,}")
    print(f"Entries discarded (non-arch)  : {total_discarded:,}")
    print(f"Output                        : {OUT_CSV}")
    print("=" * 60)


if __name__ == "__main__":
    main()
