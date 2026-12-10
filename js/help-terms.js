/* NPPL INSIDER: Help & terms (Settings > Help & terms).
   One page for the long instructions, explanations, disclaimers, data sources and credits that used to
   sit under the screens. Short safety labels stay where they are (see the "What stays on the screens" section).
   Wording is moved from the screens it came from; only abbreviations are written in full. English only. */
const HelpTerms = (() => {
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const link = (href, label) => `<a href="${href}" target="_blank" rel="noopener">${esc(label)}</a>`;

  /* Each section: id, title, open (expanded first), blocks. A block is a plain string (escaped paragraph),
     { html } (trusted HTML paragraph), { h } (small heading) or { ul: [string | { html }] }. */
  const SECTIONS = [
    { id: 'about', title: 'About this app', open: true, blocks: [
      'NPPL INSIDER is a study and planning aid for the National Private Pilot Licence (NPPL) microlight course. It is not affiliated with the Civil Aviation Authority (CAA).',
      'Always check the current official syllabus and your instructor. Confirm uncertain regulatory detail with your instructor or the current UK Aeronautical Information Publication (AIP). UK CAA, NPPL microlight and Civil Aviation Publication (CAP) 413 context only.',
      'Always check the current AIP, Notices to Airmen (NOTAMs) and weather, and get prior permission required (PPR) before you fly.'
    ] },
    { id: 'nav', title: 'Not for primary navigation', open: true, blocks: [
      { html: '<b>Not for primary navigation:</b> use the current official Civil Aviation Authority (CAA) chart and Notices to Airmen (NOTAMs). Training aid only.' },
      'This is our own chart, drawn from open data in the style of the UK 1:500,000 chart. It is not the official CAA chart and may be incomplete or out of date. Always plan with the current official CAA chart, the UK Aeronautical Information Publication (AIP) and NOTAMs.',
      'The 1:500,000 study chart in Study is a study rendering. It is not for navigation, and its data may be out of date or incomplete. Always use the current CAA chart, AIP and NOTAMs. Its colour swatches and symbols are original schematics that teach the same ideas as a UK Half-Million legend. They are not a real CAA or National Air Traffic Services (NATS) chart image.',
      'Airfield taxi animations and drawings are for study only, and not for navigation. Always use the current AIP chart and the airfield\u2019s briefing. The taxiways, aprons, boundary and buildings on the route chart are mapped by volunteers (OpenStreetMap), and some aerodromes have little or nothing mapped. Never use them to plan taxi routes: use the current official aerodrome chart.',
      'Maximum Elevation Figures (MEFs) on the study chart are computed for the study chart and are not official CAA values. A MEF is not a safety altitude.'
    ] },
    { id: 'stays', title: 'What stays on the screens, and why', blocks: [
      'These short items stay where they are, for safety and for licence reasons:',
      { ul: [
        'The amber \u201cNot for primary navigation\u201d banner at the top of the route chart, so it is always in view while you plan.',
        'The \u201cCheck with airfield\u201d tags next to individual airfields, runways, windsocks and frequencies, and the \u201cOpenStreetMap, not official\u201d tags, because each one is about that one item.',
        'The map attribution line at the bottom corner of each map (Leaflet, map tiles, airspace data and Crown copyright), because the licences of the map tiles and data require it to be visible on the map.',
        'The Met Office warnings notice and the \u201cwritten by Grok (AI)\u201d labels, the credit lines printed next to third-party weather, NOTAM, photo and imagery data, and the \u201cusually asked for\u201d label on airfield lists, so you can always see where a figure came from.',
        'The disclaimer on the first screen you accept when you open the app.'
      ] }
    ] },
    { id: 'route', title: 'Using the UK route chart', blocks: [
      { h: 'Plan a route' },
      'Search for a departure and an arrival, side by side. Use the amber + Stop-off button between them if you are landing on the way and flying another leg. Each stop-off is a landing and a new departure.',
      'On the map, with \u201cTap adds point\u201d on, a tap adds a turning point (not a landing). With \u201cTap shows info\u201d on, a tap shows the airspace details at that spot instead. Press and hold the route line (about a third of a second), then drag, to bend the route through a new point. Press and hold a point, then drag, to move it. Tap a point and choose \u201cRemove this point\u201d (or use the \u00d7 beside it in the list) to remove it.',
      'Undo steps back one change. Clear removes the whole route; on the map it asks for a second tap (\u201cTap again to clear\u201d, for 3 seconds) so a route is not lost by accident.',
      { h: 'Set altitudes' },
      'The cruising altitude sets every leg. Press a leg on the altitude strip and slide a finger up or down to give that leg its own altitude, in steps of 100 feet (ft), from 500 ft to 9,500 ft. The \u2212 and + beside a leg change it by 500 ft. Changing the cruising altitude again sets every leg back to that altitude.',
      { h: 'Wind and fuel' },
      'Use the wind at your cruising level from the Met Office Form 214 / 215, or the METAR (Meteorological Aerodrome Report). A METAR, TAF (Terminal Aerodrome Forecast) and Form 214 give the wind in degrees true; the Automatic Terminal Information Service (ATIS) and the tower give it in degrees magnetic, and this is converted for you. Set the wind speed to 0 for still air. Fuel is an estimate from the burn you enter (litres per hour from your Pilot\u2019s Operating Handbook) and the planned time; it is not a reserve and not a figure from this app.',
      { h: 'The navigation log' },
      'Distance in nautical miles (NM) along the great circle on the WGS84 earth model. True track (TT) is the initial great-circle track from each point. Magnetic variation (Var) comes from the World Magnetic Model 2025 (WMM2025) at the middle of each leg for today\u2019s date: magnetic = true \u2212 east variation. Wind correction angle (WCA) L or R of track, magnetic heading (HDG) and groundspeed (GS) are worked out with the wind triangle. Round to the nearest degree, check against your own flight log, and add your compass deviation card. Use \u2212 and + on a leg to give that leg its own altitude. Fuel is an estimate from your litres-per-hour figure, not a reserve.',
      { h: 'The route check' },
      'In route order; NM counts from the start. Vertical limits: surface (SFC), feet on QNH, or flight level (FL, on the standard 1013 hectopascals (hPa)).',
      'Where a frequency or rule is not in this app\u2019s data, it says \u201ccheck with the airfield\u201d or \u201ccheck the UK AIP\u201d. Frequencies are never guessed.',
      { h: 'The chart Key' },
      'OpenStreetMap, not official / Check with airfield. The taxiways, aprons, boundary and buildings are mapped by volunteers (\u00a9 OpenStreetMap contributors, ODbL) and shown from the same zoom as the runways. Some aerodromes have little or nothing mapped. Taxiway widths are the mapped width, or 15 metres where not mapped, and a taxiway is never drawn thinner than 3 pixels. Never use it to plan taxi routes: use the current official aerodrome chart.',
      'Zoom in to see each aerodrome with its runways. Runway ends, length, width and surface come from the UK Aeronautical Information Publication (AIP) AD 2.12 / 2.13, AIRAC 2612. A runway is never drawn thinner than 9 pixels, so on a wide view it looks wider than it is. Aerodromes that are not in the AIP show the runway mapped in OpenStreetMap, labelled \u201cnot official: Check with airfield\u201d, with no length. Aerodromes with no reliable runway data keep the chart symbol and say \u201cCheck with airfield\u201d.',
      { h: 'Radio script and simulator' },
      'Every call on your route in order, with a landing and a new departure at each stop-off. Words and numbers in [brackets] are values you are given on the day (squawk code, pressure setting, runway in use, wind). Where the app holds the airfield\u2019s own data the bracket holds an example taken from it: the example runway is one of the runways the airfield publishes in the UK AIP (AD 2.12), the one most aligned with your route, and the circuit direction is the one the AIP publishes for that runway (AD 2.20 / 2.22) or \u201cvariable\u201d. Where the app holds no such data the bracket says Check with airfield and the voice leaves it out. Phraseology: CAP 413 and CAA Safety Sense Leaflet 22 (CAP 3275, July 2026). Units and frequencies: UK AIP AD 2.18 / ENR 2.2 (AIRAC 2612). Training aid only.',
      'In the simulator, press Play. Each radio call appears as the plane reaches the point where you would make it.',
      'Voices: you, the pilot, are a British man and the controller (or radio operator or flight information officer) is a British woman, so you can hear who is speaking. The voices are recorded with the open-source Kokoro text-to-speech model and its voices (Apache 2.0 licence: pilot \u201cGeorge\u201d, controller \u201cEmma\u201d), and each call is put together from short recorded phrases. Values in [brackets] are spoken as examples (for example QNH one zero one three, squawk four five two one, and the airfield\u2019s own published runway such as runway zero six at Wycombe Air Park): on the day use the values you are given. A value the app cannot know (Check with airfield) is not spoken. A light radio effect can be switched off under Voices. If a phrase has no recording, your device\u2019s own voice reads that line.',
      { h: 'Where each call is made' },
      'Each first call is placed by distance back along your line from where it crosses the boundary, using your planned groundspeed (true airspeed and wind), so it is the same at every sim speed. Military Aerodrome Traffic Zone (MATZ): when 15 nautical miles (NM) or 5 minutes flying time from the boundary, whichever is greater (UK AIP ENR 2.2 para 2.2.1, AIRAC 2612; CAP 413 para 10.73). Control zone (CTR) or control area (CTA) transit or entry: about 10 minutes flying time before the boundary (CAA Safety Sense Leaflet 22). Aerodrome Traffic Zone (ATZ) transit and Radio Mandatory Zone (RMZ): 5 NM before the boundary, inside the 10 NM range for Tower, flight information (AFIS) and air/ground frequencies (CAP 413 para 2.6). Arrival: to an Approach or Radar unit, 15 NM or 5 minutes from the ATZ boundary, whichever is greater (Safety Sense Leaflet 22); to a Tower, AFIS or air/ground station, within 10 NM of the aerodrome (CAP 413 para 2.6). Lower Airspace Radar Service (LARS): once you are inside the unit\u2019s published service area (UK AIP ENR 1.6). No en-route call is made before you leave the departure ATZ, and every first call and clearance comes before its boundary. Where the boundary is too close to your departure for that, the script says so.',
      'Calls before and at take-off, at your departure airfield and after each stop-off (the first calls come at the start of the leg, the take-off call at the runway, the leaving call a few nautical miles out as you leave the ATZ): the words depend on the service the airfield\u2019s unit gives, from UK AIP AD 2.18. Air/Ground Communication Service (call sign \u201cRadio\u201d): radio check and request taxi information, then \u201cready for departure\u201d. The operator only gives information (runway, pressure setting, \u201cno reported traffic\u201d, surface wind): there is no taxi clearance, no take-off clearance and no \u201cat your discretion\u201d, and you decide when it is safe (CAP 413 Chapter 4 Table 3 and para 4.153; CAA SSL 22). Aerodrome Flight Information Service (\u201cInformation\u201d): request taxi and the FISO gives the holding point, runway and pressure setting, which you read back; then \u201cready for departure\u201d and \u201ctake-off at your discretion\u201d, which is not a clearance (CAA SSL 22; CAP 413 Table 1). Air traffic control (\u201cTower\u201d): request taxi, read back the taxi instruction, \u201cready for departure\u201d, then \u201ccleared for take-off\u201d, read back; say \u201cready for departure\u201d, never \u201ctake-off\u201d, until cleared (CAA SSL 22; CAP 413 Figure 24). If the AIP lists a separate Ground frequency, ask Ground for taxi. Where an ATIS is published, listen first and give the information letter and the QNH. SAFETYCOM (135.480 MHz) is only for airfields with no frequency of their own: blind calls addressed \u201c(airfield) Traffic\u201d, no reply expected (CAP 413 para 4.179-4.193). An airfield that is not in the UK AIP shows \u201cCheck with airfield\u201d: the service type is not guessed.',
      { h: 'Strips with no radio: SafetyCom' },
      'At a strip that has no radio service and no frequency of its own (the farm strips and microlight sites taken from OpenStreetMap), the script and simulator use SafetyCom blind calls on 135.480 MHz. There is no ground station: you broadcast, nobody replies, and SafetyCom is not an air traffic service (CAP 413 para 4.179, 4.182 and 4.188). Every call starts \u201c[strip name] Traffic\u201d and ends with the strip name again (para 4.182 and 4.189). Use it only within 10 NM of the strip you intend to land at and not more than 2,000 ft above aerodrome level, or not more than 1,000 ft above the promulgated circuit height if there is one (para 4.190 and 2.7). Arriving: \u201c10 miles south-west joining overhead\u201d, then (optional) \u201coverhead, joining for runway 09\u201d, \u201cdownwind runway 09\u201d (say \u201cright-hand\u201d only if it is), (optional) \u201cbase leg\u201d, \u201cfinal runway 09\u201d (para 4.194 and 4.195). Departing: (optional) \u201ctaxiing for runway 09\u201d, \u201clining up for departure runway 09\u201d (para 4.192 and 4.193), then an optional \u201cleaving the circuit\u201d call (CAA SSL 22: make additional calls to show whether you are staying in the circuit or leaving the area). The runway is the one OpenStreetMap lists for the strip, the end most aligned with your route, and is only an example; if OpenStreetMap gives none the text says Check with airfield and the voice skips it. Unless the airfield publishes its own frequency: Check with airfield. An aerodrome that is not in the UK AIP and not from OpenStreetMap, such as Popham (openAIP lists Popham Radio 129.805), stays Check with airfield: SafetyCom is not assumed without a source. A strip inside controlled airspace needs a call to the air traffic unit first (para 4.191). The optional \u201cleaving the circuit\u201d and \u201crunway vacated\u201d calls are not among the CAP 413 unattended-aerodrome examples.',
      'Units and call signs: the MATZ controlling unit from UK AIP ENR 2.2 para 2.4 (for example the Middle Wallop MATZ is Boscombe Zone 126.705, not Wallop Tower), aerodromes from UK AIP AD 2.18, and LARS from ENR 1.6 with the call sign of the AIP unit on the same frequency. An airfield that is not in the UK AIP, such as Popham, has no unit in the calls: Check with airfield.',
      'To skip ahead or go back, drag the plane along the route line: it stays on the line, and the radio panel shows the call for that spot, with the next call below it. Skip to next call and Previous call jump to a call and move the plane to the place where it is made. Dragging or skipping stops any radio call that is being spoken. Dragging starts only on the plane, so the rest of the map still pans as usual.'
    ] },
    { id: 'weather', title: 'Weather, forecasts and warnings', blocks: [
      { h: 'Live weather maps' },
      'Cloud and satellite: up to now, real satellite pictures (EUMETSAT Meteosat), one every hour for the last 24 hours. After now: the Met Office model\u2019s forecast cloud cover drawn over the map, because a satellite cannot photograph the future.',
      'Wind: moving white lines show the wind flowing: faster lines mean stronger wind. Colours show wind speed. Numbers are knots (kt): the Met Office model forecast for the exact spot under each number. Zoom in for more numbers. Tap anywhere for that spot\u2019s forecast and its winds and temperatures at height. At heights above the ground, blank areas mean the ground there is higher than that height.',
      'Temperature: numbers are degrees Celsius (\u00b0C): the Met Office model forecast for the exact spot under each number. Zoom in for more numbers. Tap anywhere for that spot\u2019s forecast and its winds and temperatures at height.',
      'Rain: Met Office model forecast of rain, showers and snow (melted, as water) falling in the hour up to the time shown, in millimetres per hour (mm/h). This is a forecast, not rain radar. No colour means less than 0.1 mm/h. Rough guide: under 1 mm/h is light, 1 to 4 mm/h moderate, over 4 mm/h heavy. On the whole-UK view the colours are smoothed between forecast points about 100 kilometres (km) apart, so a small shower between them may not show; zoom in for closer points. Numbers show millimetres (mm) of rain in that hour, at the exact spot under each number; dry spots have no number. Tap anywhere for that spot\u2019s forecast.',
      'Pressure: colours and lines show air pressure at mean sea level, in hectopascals (hPa). Lines are drawn every 4 hPa. H and L appear only where a high or a low stands out clearly. Zoom in for more numbers. Tap anywhere for that spot\u2019s pressure and its winds and temperatures at height.',
      { h: 'Winds and temperatures at height' },
      'Icing caution: highlighted heights are between +2 \u00b0C and \u221210 \u00b0C with relative humidity of 80% or more, so cloud and airframe icing are possible there. When no height above the ground in the table is between +2 \u00b0C and \u221210 \u00b0C with relative humidity of 80% or more, the page says so.',
      'Heights are the model\u2019s pressure levels, in feet (ft) above mean sea level (AMSL), rounded to 100 ft. Carburettor icing can happen in damp air well above 0 \u00b0C, even near the ground. Wind is the direction it blows from, in degrees true, and speed in knots (kt). Guidance only: for flight planning use the official Met Office forecasts, including Form 214 (spot winds and temperatures) and Form 215 (UK low-level weather).',
      { h: 'Forecast cards' },
      'Every 3 hours, UK time. Arrows point the way the wind is blowing. Wind in degrees true and knots (kt).',
      'All values are computer model forecasts, not observations. \u201cDaytime\u201d means 09:00 to 18:00 UK time. Cloud base is a model estimate in feet (ft) above ground; the Met Office global model does not give one, so it shows only for about the first 2 days. Chance of rain is Open-Meteo\u2019s blend of models.',
      { h: 'Airfield weather' },
      'Runway numbers come from the magnetic heading, rounded to 10\u00b0. METAR winds are true; ATIS and tower winds are magnetic. These figures use true for both.',
      'Computer model forecast for the airfield position, not an observation: Open-Meteo using Met Office models (UK high-resolution and global). Wind is direction in degrees true, then speed in knots. 2,000 feet is approximated by the 950 hectopascal (hPa) pressure level. Rain in millimetres (mm) per hour. Visibility 10 km or more is written 9999 in a METAR. Cloud cover is not shown because this model gives no cloud base.',
      { h: 'My flying limits (go / no-go check)' },
      'The Live weather page compares the forecast with these limits. The numbers already filled in are examples only, not rules. Set your own with your instructor, for your aircraft and your experience. \u201cCaution\u201d shows when the forecast is within 3 knots (kt) of a wind limit, 500 feet (ft) of the cloud limit or 2 kilometres (km) of the visibility limit.',
      'What the app checked: forecast from Open-Meteo.com, Met Office UK 2 km and global 10 km models (UK Met Office data, CC BY-SA 4.0); chance of rain: Open-Meteo best match. Model forecasts, not observations. METAR and TAF: MET Norway (api.met.no, CC BY 4.0). Runway true headings from the UK Aeronautical Information Publication (AIP) data in the app; the runway in use is the airfield\u2019s choice.',
      { h: 'Met Office warnings and Grok summaries' },
      'Live Met Office Weather Warnings, and a short plain-English summary of each one written by Grok (AI), come through the NPPL INSIDER server. Paste its address in Settings once it is set up. Without it, live warnings stay off. The go / no-go check never uses Grok or the server.'
    ] },
    { id: 'notams', title: 'NOTAMs and airfield pages', blocks: [
      'Notices to Airmen (NOTAMs): add an airfield first to show only notices within 25 or 50 nautical miles (NM) of your airfields. Until then the map stays on the whole United Kingdom.',
      'The UK AIP and National Air Traffic Services (NATS) are authoritative for NOTAMs. Free feeds may be incomplete for UK EG** fields.',
      'Confirm all frequencies, prior permission required (PPR) and runway details with the AIP and the airfield before flight.',
      'Animated taxi routes are not drawn where the official chart does not publish a single fixed path. The satellite photo, runways, windsock and any holding-point signposts still show the published layout.'
    ] },
    { id: 'fly', title: 'Plan a Flight: moving map, GPS and live traffic', blocks: [
      { html: '<b>Not for primary navigation. Traffic is not for collision avoidance.</b> Keep a good lookout, and fly with the current official Civil Aviation Authority (CAA) chart and Notices to Airmen (NOTAMs).' },
      { h: 'Plan' },
      'Plan a Flight is the Plan tab: a full-screen map with a panel at the bottom. Drag the panel\u2019s handle up or down (or tap it) to see more or less. Tap the layers button at the top right to choose the 1:500,000 chart, Satellite or Simple view; the full disclaimer is there too. Checks and prep (flight preparation, the trip planner, aircraft checks, take-off and landing, and emergencies) is in the panel under More.',
      'Plan a Flight uses the same route editor as the UK route chart, so a route you plan there is also there if you open the UK route chart (Radio sim and nav log) afterwards. Type where you are going under Flying to, then set Flying from, add waypoints by name or by tapping the map, and press and hold the route line, then drag, to bend it. Tap \u2606 beside Flying to or Flying from to keep a place in Favourites. Plan a Flight opens on the Simple map with no route each time, so an old route is never loaded by itself; tap a recent route to plot it again. You can switch to the 1:500,000 chart or Satellite with the layers button. Routes you plan or fly are kept in Recent routes (the newest 12, one for each From and To pair) so you can plot them again with one tap. Favourites and recent routes stay on this phone only.',
      { h: 'GPS moving map' },
      'Go on the route card starts the GPS moving map, using this phone\u2019s own location service; End on the bar at the bottom stops it. The cyan aircraft is you, the dotted line is where you have been, and the dashed yellow line points to the next waypoint. The bar at the bottom shows your ground speed, track and GPS altitude. The banner at the top shows the next waypoint, its distance in nautical miles (NM), its bearing in degrees true (\u00b0T) and the time to go, worked out from your GPS ground speed (GS) once you are moving faster than 20 knots (kt). The estimated time of arrival (ETA) is in UK time. A waypoint counts as reached within 0.5 NM, or once you have flown past it.',
      'The map is always north up: the top of the map is true north. Following keeps your aircraft in the middle of the map; moving the map yourself stops following until you tap the arrow button again. While the GPS is on, a tap on the map shows information instead of adding a point.',
      'GPS altitude is not pressure altitude: fly by your altimeter. On iPhone, a web app only gets the position while it is open on screen. The app asks the phone to keep the screen on while the GPS is on, but if the screen locks or you switch apps, the position stops until you come back.',
      { h: 'Live traffic' },
      'Traffic comes from the adsb.lol community network of ground receivers (Open Database Licence (ODbL) 1.0, provided as is, with no promise of accuracy or timeliness). It only shows aircraft whose transponder sends a position (Automatic Dependent Surveillance\u2013Broadcast (ADS-B), or multilateration (MLAT) where the network works it out). Many light aircraft and microlights send nothing, or use FLARM or PilotAware only, and will not appear. Reports can be a minute or more old. Each target shows its callsign, its pressure altitude on 1013 hectopascals (hPa) (not corrected to the QNH) and its direction of travel. A target fades after 15 seconds without a new report and disappears after 90 seconds.',
      'adsb.lol does not let a web page read it directly (it sends no cross-origin resource sharing (CORS) permission), so the app reads it through a small relay whose address you enter under Traffic relay address.',
      'PilotAware Rosetta sends traffic on its own Wi-Fi as GDL90 or FLARM-style data over User Datagram Protocol (UDP) and Transmission Control Protocol (TCP) network ports. Browsers do not let a web app on a secure (https) page open those, so the app cannot read PilotAware by itself. A phone-app version with a PilotAware link would show it automatically, with PilotAware targets in orange.'
    ] },
    { id: 'plan', title: 'Plan a flight and the trip planner', blocks: [
      'Study aid and planning helper, not for sole operational decision. Confirm with the Met Office, NATS, official NOTAMs, the AIP and your instructor.',
      'Fuel kg = litres \u00d7 SG (Specific Gravity, default 0.72). Max fuel = leftover mass to MTOW (Maximum Take-Off Weight) \u00f7 SG, capped by tank. Max cockpit = MTOW \u2212 empty \u2212 full-tank fuel. Study aid only.',
      'Study aid. Confirm fuel policy with Air Navigation Order (ANO) teaching or your instructor. Not a substitute for a real flight computer in the exam room if required. Not a substitute for instructor dual instruction, the POH or the current UK regulations.'
    ] },
    { id: 'study', title: 'Study, practice and exams', blocks: [
      'Scores are for personal study only. Official exams differ. Confirm with your instructor.',
      'Timed papers use about 1.5 minutes per question. Official exams differ: confirm with your instructor.',
      'Tap a weak item for a full explanation, then a lesson, then 3 similar retest questions. An item stays in the list until you clear it by passing a retest.',
      'Study paper only, not an official exam. Confirm methods with your instructor. CRP-1 is the UK circular computer (same ideas as an E6B).',
      'Not a substitute for instructor dual instruction, the POH or the current UK regulations. Confirm local procedures with your instructor. The Pilot\u2019s Operating Handbook (POH), your instructor and aircraft-specific drills override these study checklists, steps and drills.',
      'Symbols follow the CAA 1:500,000 legend (2025 legend sheet). Differences on this study chart: it also shows woods, power lines, airway centre-lines and extra contours; terrain is one 500 ft tint with hill shading; Maximum Elevation Figures (MEFs) are our own calculation; small strips come from OurAirports. Customs boxes, approach feathers, light beacons, ASR/FIS boundaries and Areas of Intense Aerial Activity (AIAAs) are not drawn. Items marked \u201cNot in this area\u201d do not occur on this part of the chart. Study rendering only: not for navigation, data may be out of date.',
      { h: 'Videos' },
      'Third-party videos; confirm technique with your instructor. Not a substitute for dual instruction, the POH or the current UK regulations.',
      'Circuit video: legs, left- and right-hand circuits, overhead join, C42 take-off, circuit and approach speeds (80 hp and 100 hp) and flap, downwind call and checks, aiming point, crosswind technique, round-out, touch-and-go and go-around. Figures from the C42 handbook. It loads only when you tap play (about 44 MB, needs a connection, not saved offline). Study aid only; follow your instructor, the POH and local procedures.',
      'Take-off and landing video: take-off, climb-out, crosswind, downwind, base, final, landing and go-around. It loads only when you tap play (about 20 MB, needs a connection, not saved offline). Study aid only; follow your instructor and local procedures.'
    ] },
    { id: 'sources', title: 'Data sources, attributions and credits', blocks: [
      { h: 'Route chart' },
      { ul: [
        { html: 'Airspace, aerodromes, navigation aids and visual reporting points (VRPs): ' + link('https://www.openaip.net', 'openAIP') + ', licensed ' + link('https://creativecommons.org/licenses/by-nc/4.0/', 'CC BY-NC 4.0') + '; boundaries kept to within about 3 metres of openAIP\u2019s.' },
        'Aerodrome Traffic Zones (ATZs): read straight from the UK AIP (AD 2.17 for each aerodrome, ENR 2.2 for military ones), because the openAIP export misses some, such as Farnborough and the ATZs inside the London control zones. Airfield positions in the search: UK AIP AD 2.2 (checked to within 1 metre). Airfields that are not in the UK AIP come from openAIP and are marked \u201cCheck with airfield\u201d.',
        'Magnetic variation: World Magnetic Model 2025 (WMM2025, NOAA and the British Geological Survey), worked out for each leg and today\u2019s date. Distances and tracks: great circle on the WGS84 earth model.',
        'Unit callsigns and frequencies marked \u201cUK AIP data\u201d, and obstacles: ASSelect UK airspace data by Alan Sparrow (CC0), from the UK AIP. Airfield sheets: UK AIP AD 2 (AIRAC 29 OCT 2026).',
        'NOTAMs: the National Air Traffic Services (NATS) public Pre-flight Information Bulletin (PIB).',
        'Procedures: Skyway Code (CAP 1535), CAP 413 Radiotelephony Manual, Rules of the Air Regulations 2015, UK AIP ENR.',
        'Lower Airspace Radar Service (LARS) notes: UK AIP ENR 1.6 (units, frequencies, Farnborough sectors).',
        'Satellite view: Esri World Imagery (\u00a9 Esri and its data partners).',
        'The 1:500,000 chart and Simple base maps are our own drawing. Terrain layer tints from the open Terrarium elevation tiles (SRTM, GMTED and others; AWS Open Data); towns, woods, water, rivers, roads, railways and place names in Great Britain from OS Open Zoomstack (contains OS data \u00a9 Crown copyright and database right, Open Government Licence v3.0); Northern Ireland from OpenStreetMap (\u00a9 OpenStreetMap contributors, ODbL). Condensed labels: Roboto Condensed (SIL Open Font License). Nothing is copied or traced from CAA charts.',
        { html: 'Runway layouts when you zoom in: runway ends, true bearings, length, width and surface from the UK AIP AD 2.12 and AD 2.13 (AIRAC 2612) for every aerodrome in the UK AIP. For aerodromes that are not in the UK AIP, the runway line mapped in ' + link('https://www.openstreetmap.org/copyright', 'OpenStreetMap') + ' (\u00a9 OpenStreetMap contributors, ODbL), used only where its direction agrees with openAIP, drawn dashed and marked \u201cCheck with airfield\u201d. Where neither is reliable, no runway is drawn and the aerodrome is marked \u201cCheck with airfield\u201d. Our own drawing.' },
        { html: 'Aerodrome layout when you zoom in (taxiways, taxiway letters, aprons and parking areas, the aerodrome boundary, hangars, terminals, control towers and holding positions): ' + link('https://www.openstreetmap.org/copyright', 'OpenStreetMap') + ' aeroway data (\u00a9 OpenStreetMap contributors, ODbL), simplified and saved in the app so it works offline. <b>OpenStreetMap, not official: Check with airfield.</b> It is drawn by volunteers, so some aerodromes have little or nothing mapped, taxiway widths and surfaces are only shown where they are mapped, and it can be out of date. Nothing is copied or traced from CAA charts, and the AIP runway drawing always stays on top.' },
        { html: 'Farm strips, private strips, microlight and gliding sites that openAIP does not list: ' + link('https://www.openstreetmap.org/copyright', 'OpenStreetMap') + ' (places tagged aeroway=aerodrome or aeroway=airstrip, \u00a9 OpenStreetMap contributors, ODbL), with the runway line where OpenStreetMap maps one and its direction agrees with its own runway numbers. Each one keeps only what OpenStreetMap gives: name, position, and elevation, surface and radio frequency where they are tagged. A site is left out when it has no name, is marked disused or closed, has a mapper\u2019s note doubting it is still active or that its position is right, or is within about 1 km of an aerodrome already on the chart (or 3 km with a similar name). openAIP\u2019s list is used to drop duplicates and fields it marks as closed. Where OpenStreetMap maps them, a strip also gets its outline, aprons, taxiways, hangars and other airfield buildings, and (only where checked on the satellite photograph) a windsock, drawn the same way as at the bigger aerodromes. Buildings are kept only when they are tagged as hangars or airfield buildings, or are a barn, shed, industrial or farm building inside the strip\u2019s mapped outline or within about 120 m of its runway (a plain building=yes beside a runway is left out, because it is usually a house); houses, anything with an address, and anything a mapper has marked disused, proposed or uncertain are left out. Nothing is traced from imagery. Drawn with a <b>dashed ring</b> (S strip, M microlight, glider symbol for gliding) and shown only from closer zoom levels. <b>openAIP / OpenStreetMap, not official, PPR (prior permission required) likely, Check with airfield.</b> Nothing is taken from commercial or club strip guides.' },
        { html: 'Circuits (the Circuits button on the route chart, shown when you zoom in close to an aerodrome; tap it to show or hide them): the circuit direction for each runway (left-hand or right-hand, or variable) and the fixed-wing circuit height come only from the UK AIP AD 2.20 and AD 2.22 (AIRAC 2612), read for each aerodrome and checked by hand. Microlight circuit heights and the main avoid-overflying notes are shown where the AIP gives them (shortened). The shape on the map is an illustrative rectangle of a generic size, not the published pattern or any published circuit diagram: follow the published procedure and the airfield\u2019s instructions. Where the AIP says the direction is variable both sides are drawn dashed, \u201cVariable: as notified by the airfield\u201d. Where no direction is published (including every OpenStreetMap-only strip), or the AIP wording is not clear enough to draw, nothing is drawn and the map says \u201cCircuit: Check with airfield\u201d. Directions and heights are never guessed.' },
        { html: 'Circuit join in the Radio sim (under the map, when your route ends at an aerodrome whose circuit direction the UK AIP publishes): choose the runway and an overhead join, a downwind join or a straight-in approach, and the plane flies it with the matching radio calls. The overhead join follows the general UK pattern (cross overhead, descend on the dead side, cross the upwind end at circuit height, join crosswind); the shapes are illustrative and the calls are training examples in the style of the Civil Aviation Authority (CAA) Radiotelephony Manual (CAP 413), not the procedure for that aerodrome. A straight-in approach or an overhead join may not be accepted everywhere: always follow the published procedure and the instructions you are given. Where no direction is published the sim says \u201cCircuit: Check with airfield\u201d and offers no join.' },
        { html: 'Windsocks when you zoom in further (from zoom 13.5): a precise point from ' + link('https://www.openstreetmap.org/copyright', 'OpenStreetMap') + ' (nodes tagged aeroway=windsock or man_made=windsock; \u00a9 OpenStreetMap contributors, ODbL), only where the position is known for certain. Positions that are tagged approximate, or that a mapper says have been moved, or that could not be confirmed, are left out. Nothing is guessed. <b>OpenStreetMap, not official: Check with airfield.</b> If an aerodrome has no windsock on the chart, its position is not in this data.' }
      ] },
      { h: 'Study chart (1:500,000 legend trainer)' },
      { ul: [
        'Styled after the CAA 1:500,000 VFR chart (legend edition 2025). Built 31 Oct 2026 from aeronautical data effective AIRAC 2026-10-29.',
        'Contains OS data \u00a9 Crown copyright and database right 2026 (VectorMap District, Open Names, Open Rivers, Open Built Up Areas, Terrain 50). Terrain 50 and the UK AIP obstacle data are used to compute the Maximum Elevation Figures (plus 300 ft).',
        'Aeronautical: UK AIP (NATS Aeronautical Information Service) AIRAC 2026-10-29: AD 2, ENR 1.6, 2.1, 3, 4.1, 5.1, 5.4 (obstacles), 5.5; visual reporting point dataset. Airspace geometry via yaixm (A. Sparrow).',
        'Military aerodrome positions, minor airstrips, heliports and disused airfields: OurAirports (crowd-sourced, public domain), not an official source. Magnetic variation: NOAA/BGS WMM2025.'
      ] },
      { h: 'Weather and NOTAMs' },
      { ul: [
        'Satellite pictures: \u00a9 EUMETSAT (Meteosat Third Generation, GeoColour), through EUMETView. Forecasts: Open-Meteo.com, Met Office UK 2 km and global 10 km models (UK Met Office data, CC BY-SA 4.0); Open-Meteo, CC BY 4.0. Base maps: \u00a9 Esri, HERE, Garmin, \u00a9 OpenStreetMap contributors.',
        'METAR and TAF: MET Norway (api.met.no), CC BY 4.0.',
        'Weather Warnings: Met Office. Summaries: written by Grok (AI). If they differ, the Met Office text is right.',
        'NOTAMs: National Air Traffic Services (NATS) Pre-flight Information Bulletin (PIB); the UK AIP and NATS are authoritative.'
      ] },
      { h: 'Photos, imagery and the app itself' },
      { ul: [
        'Airfield photos: Wikimedia Commons only (see the credit under each photo). Webcams link out; feeds are not embedded. Live Google Maps imagery is not saved for offline use and may be out of date.',
        { html: '<b>Background photograph.</b> ' + esc('A still photograph of the Milky Way with a stronger purple and magenta core. Photo: Robert Gruszecki (Pexels). Free to use under the Pexels licence. Trees cropped out, then darkened so the tiles and text stay readable.') },
        { html: '<b>Aircraft model.</b> ' + esc('The Home aircraft is based on \u201cCessna172\u201d by KOG_THORNS, licensed under Creative Commons Attribution 4.0 (CC BY 4.0). The interior was removed, the model was reoriented, and it was rematerialed as polished natural metal, with NPPL lettering added.') + ' Source: ' + link('https://sketchfab.com/3d-models/cessna172-d1b15841c29c43d0862667300bad55a4', 'Sketchfab model') + ' \u00b7 Licence: ' + link('https://creativecommons.org/licenses/by/4.0/', 'CC BY 4.0') }
      ] }
    ] }
  ];

  /* The notice that used to sit at the foot of each study screen. Texts come from the same data files the
     screens read, so they are word for word. Missing data files are skipped. */
  const ref = (fn) => { try { return fn(); } catch (_) { return undefined; } }; /* a data file that did not load is skipped */
  function areaNotices() {
    const meta = (o) => (o && o.meta && o.meta.disclaimer) || '';
    const list = [
      ['Plan a flight (flight preparation)', (ref(() => FLIGHT_PREP) || {}).disclaimer],
      ['Plan a trip', (ref(() => TRIP_PLAN) || {}).disclaimer],
      ['C42 pre-flight checks', [(ref(() => C42_CHECKS) || {}).attribution, (ref(() => C42_CHECKS) || {}).disclaimer].filter(Boolean).join(' ')],
      ['Aircraft', (ref(() => AIRCRAFT_DATA) || {}).disclaimer],
      ['Circuits', (ref(() => CIRCUITS_DATA) || {}).disclaimer],
      ['Take-off and landing', (ref(() => LANDING_DATA) || {}).disclaimer],
      ['Airfields', (ref(() => AIRFIELDS_META) || {}).disclaimer],
      ['CRP-1 and navigation drills', meta(ref(() => CRP_DRILLS))],
      ['Flight Radiotelephony Operator\u2019s Licence (FRTOL) drills', meta(ref(() => FRTOL_DRILLS))],
      ['Daily METAR decode', meta(ref(() => MET_DAILY))],
      ['Air law currency cards', meta(ref(() => LAW_CURRENCY))],
      ['Signs and signals', meta(ref(() => SIGNS_SIGNALS))],
      ['1:500,000 chart legend trainer', 'Study aid \u2014 original schematic legend. Not a CAA/NATS chart. Confirm with current Half-Million, AIP, NOTAMs & instructor.'],
      ['Glossary', 'Study aid only \u2014 confirm meanings with your instructor, current AIP, and CAP 413. Not official CAA material.'],
      ['Exam history', 'Study tracking only \u2014 not an official exam record.']
    ];
    return list.filter((x) => x[1]);
  }

  const ABBREVIATIONS = [
    ['AD', 'Aerodrome (section of the UK AIP)'], ['AFIS', 'Aerodrome Flight Information Service'],
    ['AGL', 'above ground level'], ['AIP', 'Aeronautical Information Publication'],
    ['AIRAC', 'Aeronautical Information Regulation and Control (the 28-day data cycle)'],
    ['AMSL', 'above mean sea level'], ['ATC', 'Air Traffic Control'], ['ATIS', 'Automatic Terminal Information Service'],
    ['ATZ', 'Aerodrome Traffic Zone'], ['CAA', 'Civil Aviation Authority'], ['CAP', 'Civil Aviation Publication'],
    ['ENR', 'En-route (section of the UK AIP)'], ['FL', 'flight level'], ['MATZ', 'Military Aerodrome Traffic Zone'],
    ['MEF', 'Maximum Elevation Figure'], ['METAR', 'Meteorological Aerodrome Report'], ['MTOW', 'Maximum Take-Off Weight'],
    ['NATS', 'National Air Traffic Services'], ['NOTAM', 'Notice to Airmen'], ['NPPL', 'National Private Pilot Licence'],
    ['POH', 'Pilot\u2019s Operating Handbook'], ['PPR', 'prior permission required'], ['SERA', 'Standardised European Rules of the Air'],
    ['SFC', 'surface'], ['TAF', 'Terminal Aerodrome Forecast'], ['VRP', 'visual reporting point']
  ];

  function blockHtml(b) {
    if (typeof b === 'string') return `<p>${esc(b)}</p>`;
    if (b.h) return `<h4 class="ht-h4">${esc(b.h)}</h4>`;
    if (b.html) return `<p>${b.html}</p>`;
    if (b.ul) return `<ul class="ht-ul">${b.ul.map((x) => `<li>${typeof x === 'string' ? esc(x) : x.html}</li>`).join('')}</ul>`;
    return '';
  }

  function allSections() {
    const out = SECTIONS.slice();
    const notices = areaNotices();
    const at = out.findIndex((x) => x.id === 'sources');
    const extra = [];
    if (notices.length) extra.push({ id: 'areas', title: 'Study notices for each area', blocks: [
      'Each of these notices used to sit at the foot of its own screen. They are word for word as before.',
      { ul: notices.map(([area, txt]) => ({ html: '<b>' + esc(area) + '.</b> ' + esc(txt) })) }
    ] });
    extra.push({ id: 'abbr', title: 'Abbreviations', blocks: [
      'Abbreviations used in the notices above, written in full.',
      { ul: ABBREVIATIONS.map(([a, f]) => ({ html: '<b>' + esc(a) + '</b>: ' + esc(f) })) }
    ] });
    out.splice(at, 0, ...extra.slice(0, extra.length - 1));
    out.push(extra[extra.length - 1]);
    return out;
  }

  function view() {
    return `<div class="ht" id="help-terms">
      <p class="ht-lead">The long instructions, explanations, disclaimers, data sources and credits for the whole app, in one place. The short safety labels stay on the screens.</p>
      ${allSections().map((s) => `<details class="card ht-sec" id="ht-${s.id}"${s.open ? ' open' : ''}>
        <summary><h3>${esc(s.title)}</h3></summary>
        ${s.blocks.map(blockHtml).join('')}
      </details>`).join('')}
    </div>`;
  }

  return { view, SECTIONS, allSections, areaNotices };
})();
