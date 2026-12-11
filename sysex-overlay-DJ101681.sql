-- SysEx Overlay - Lighting Interactive Driver Assignment --
-- V1.17 -- (NOT YET SAVED to DJ 101681. Adds Cabled to the hub Element rows. V1.16 is live there.)
-- V1.15 -- (DJ 101681: revision 102, 2026-11-17. V1.15 adds Unit_ControlAddressCount and the +ve/-ve/MAX
--          SecondaryPowerNodes to the assessment, as DJ 100874 sends them, so tunable fittings are flagged embedded.
-- V1.14 -- (DJ 101681: saved as revision 97, 2026-10-27; V1.13 was revision 92. V1.14 adds the PositionType's UoM to the
--          assessment, so a quantity reads as a count or as metres. V1.11 sends every Element in the hub; V1.12 (revision 86) sends the
--          assessment for every hub and states @OverlayVersion; V1.13 gives every hub of a
--          @Container_TypeRef type a button, even one nothing points at yet)

--SQL HEADER--
DECLARE @Container_TypeRef AS varchar(max) = 'PSU.HUB';   -- comma separated list of PSU-HUB Types
DECLARE @SystemBranchID   AS INT          = 10470;        -- only used when @SystemSetID = 0
DECLARE @SystemSetID      AS INT          = 0;            -- 0 = latest committed set of @SystemBranchID
DECLARE @EntityTypeFilter AS varchar(max) = NULL;


-- SQL BODY ---

DECLARE @ToolOrigin       AS varchar(200) = 'https://wallcop100.github.io';
DECLARE @ToolPath         AS varchar(200) = '/driverassignmenttool/api/';
DECLARE @DataVersion      AS varchar(50)  = '';           -- blank = @SystemSetID. See notes.
-- Sent in dat:init. The tool compares it with the version it was built against and
-- tells the user to update this overlay when they differ - bump it on every save.
DECLARE @OverlayVersion   AS varchar(20)  = '1.17';

-- SysEx Overlay - Lighting - Driver Assignment Tool. Puts a launcher on every
-- PSU-HUB position. Design rationale and load-bearing gotchas (setup order,
-- no onclick guard, absolute iframe src, the '>' prefix, escaping model,
-- load-time caching) are in this DataJoin's internal notes - read those
-- before touching setup order, the JS handler, or overlay attribute plumbing.
-- User docs: DataJoins & Overlays > Documentation > Lighting Documentation >
-- Lighting Overlays > Driver Assignment Tool (page 140146).

DECLARE @NL varchar(2) = CHAR(13)+CHAR(10);

-- Header DECLAREs become this DataJoin's PARAMETER SET, and the stored value
-- wins over the literal in the header. Test for a valid absolute origin, NOT
-- just for blank: a stored '/' is non-blank and produced src='//driver...'.
IF LEFT(ISNULL(@ToolOrigin,''),4) <> 'http' SET @ToolOrigin = 'https://wallcop100.github.io';
IF LEFT(ISNULL(@ToolPath,''),1)   <> '/'    SET @ToolPath   = '/driverassignmenttool/api/';
SET @ToolOrigin = LEFT(@ToolOrigin, LEN(@ToolOrigin) - CASE WHEN RIGHT(@ToolOrigin,1)='/' THEN 1 ELSE 0 END);
WHILE LEFT(@ToolPath,2) = '//' SET @ToolPath = RIGHT(@ToolPath, LEN(@ToolPath)-1);
IF ISNULL(@Container_TypeRef,'')= '' SET @Container_TypeRef= 'PSU.HUB';

-- The point-in-time token that keys the user's saved session. A SystemSetID is
-- the right value when there is one: it changes exactly when the design does,
-- so unsaved work is offered back while the data is unchanged and retires when
-- it is not. Falling back to today's date only retires sessions daily, which is
-- safe but blunt.
-- Resolve the set/branch pair: give either, derive the other. MUST run before
-- Rehydrates from @SystemSetID.
IF ISNULL(@SystemSetID,0) = 0 AND ISNULL(@SystemBranchID,0) <> 0
    SET @SystemSetID = (SELECT TOP 1 SystemSetID FROM SystemSets
                        WHERE SystemBranchID = @SystemBranchID ORDER BY Added DESC);
IF ISNULL(@SystemBranchID,0) = 0
    SET @SystemBranchID = (SELECT TOP 1 SystemBranchID FROM SystemSets
                           WHERE SystemSetID = @SystemSetID);
DECLARE @Ver varchar(50) = ISNULL(NULLIF(@DataVersion,''), CONVERT(varchar(50), @SystemSetID));
-- No date fallback now: the set id IS the point in time.
DECLARE @Branch varchar(50) = CONVERT(varchar(50), ISNULL(@SystemBranchID,0));

{{>SystemSetDesignDB}}

-- A driver's parts, captured BEFORE the generated (_EE) rows are removed below.
-- A CV wrapper such as ET-CVR-D-24-2CH-01 holds a DC/DC driver and its supply as
-- child Elements, and on every set measured those children are generated at
-- commit: 31 of them under 108857's wrappers, 87 under 109311's, none real. One
-- row per wrapper type and child type is all the space layout needs; where each
-- part sits is stated on the wrapper type's own Parameters, not here.
IF OBJECT_ID('tempdb..#Compositions') IS NOT NULL DROP TABLE #Compositions;
SELECT P.TypeRef AS ParentTypeRef, C.TypeRef AS ChildTypeRef,
       MAX(ISNULL(C.Quantity, 1)) AS Quantity, MIN(ISNULL(C.SortOrder, 0)) AS SortOrder
INTO   #Compositions
FROM   #ElementsRaw C
JOIN   #ElementsRaw P ON P.Ref = C.ContextRef AND C.ContextType = 'Element'
WHERE  ISNULL(C.IsDeleted, '') = '' AND ISNULL(P.IsDeleted, '') = ''
GROUP BY P.TypeRef, C.TypeRef;

--|Remove Deleted|--
	DELETE FROM #LocationsRaw WHERE NOT ISNULL(IsDeleted,'')='';
	DELETE FROM #PositionsRaw WHERE NOT ISNULL(IsDeleted,'')='';
	DELETE FROM #PositionTypes WHERE NOT ISNULL(IsDeleted,'')='';
	DELETE FROM #ElementsRaw WHERE NOT ISNULL(IsDeleted,'')='';
	DELETE FROM #ElementsRaw WHERE Ref LIKE '_EE%'; --Remove Expanded Entities
--|Drop ID_|--  guarded, so a re-run or an upstream drop cannot break the batch
	IF COL_LENGTH('tempdb..#LocationsRaw','ID_') IS NOT NULL ALTER TABLE #LocationsRaw DROP COLUMN [ID_];
	IF COL_LENGTH('tempdb..#PositionsRaw','ID_') IS NOT NULL ALTER TABLE #PositionsRaw DROP COLUMN [ID_];
	IF COL_LENGTH('tempdb..#PositionTypes','ID_') IS NOT NULL ALTER TABLE #PositionTypes DROP COLUMN [ID_];
	IF COL_LENGTH('tempdb..#ElementsRaw','ID_')  IS NOT NULL ALTER TABLE #ElementsRaw  DROP COLUMN [ID_];

{{>CalculatedPositions}}
DECLARE @EntityTypeFilter AS varchar(max) = @Container_TypeRef;
{{>LinkPowerFlow}}

{{>DriverForm}}
{{>LinkList}}

/* ---- 0. type library: one CSV for the whole page, not per hub -----------------------
   dat:types protocol (EMBEDDING.md §4a). The tool joins on ElementTypeRef and
   fills Driver Restrictions / Node Restrictions from this library wherever the
   per-hub CSV leaves them blank. One row per type+node so node-level limits are
   preserved. Sent once before dat:init - postMessage preserves order.

   Sourced from #ElementTypes, not from the drivers in use. That is what lets a
   page with NO drivers anywhere - a tender design - still have parts to size
   against, and it gives the tool the whole library rather than only what is
   already placed.

   A driver is a type with output nodes. '<' is the DIRECTION marker, not a
   driver marker, and LED driver types are routinely written without one -
   {OP.01}, {OP.01,OP.02} - which is what DriverForm's @NodeWarning reports.
   Requiring '<' dropped real drivers from the library: 11 of 11 driver types on
   set 109311, 9 of 21 on 109303, seven of those in use. The symptom is a tool
   offering only the types the open hub already has. So an OP. node counts as an
   output however it was written, and Channels counts nodes rather than '<'s - a
   {OP.01,OP.02} type is 2CH, not 0CH, and a 0CH type cannot be sized against.

   The columns are stated outright rather than composed into "Driver
   Restrictions", because the composed form is order-dependent: a driver-level
   MaxForwardVoltage(fV) between the watts and the rating reads as
   "50W | 55fV | 0.35A", which parses as CC/CV UNDECLARED and makes the type
   unusable for sizing. The tool prefers these columns and falls back to the
   composed string for older hosts. */
DECLARE @TypesCsv varchar(max);
SELECT @TypesCsv = '"ElementTypeRef","ElementTypeName","MaxPower(W)","CurrentRange","OutputVoltage(V)",'
+ '"NodeMaxPower(W)","NodeMaxForwardVoltage(fV)","NodeCurrent","ControlType","BallastCountPerUoM","Channels","Parameters","IsTBC","IsPropertiesTBC",'
+ '"Details","Description","InternalNotesText","ExternalNotesText","ExtRef"'
+ @NL + STRING_AGG(CONVERT(varchar(max),
    '"'+REPLACE(ISNULL(t.Ref,''),'"','""')+'",'
  + '"'+REPLACE(ISNULL(t.Name,''),'"','""')+'",'
  + '"'+REPLACE(ISNULL(CONVERT(varchar(max),t.[MaxPower(W)]),''),'"','""')+'",'
  + '"'+REPLACE(ISNULL(CONVERT(varchar(max),t.CurrentRange),''),'"','""')+'",'
  + '"'+REPLACE(ISNULL(CONVERT(varchar(max),t.[OutputVoltage(V)]),''),'"','""')+'",'
  + '"'+REPLACE(ISNULL(CONVERT(varchar(max),t.[NodeMaxPower(W)]),''),'"','""')+'",'
  + '"'+REPLACE(ISNULL(CONVERT(varchar(max),t.[NodeMaxForwardVoltage(fV)]),''),'"','""')+'",'
  + '"'+REPLACE(ISNULL(CONVERT(varchar(max),t.NodeCurrent),''),'"','""')+'",'
  + '"'+REPLACE(ISNULL(CONVERT(varchar(max),t.ControlType),''),'"','""')+'",'
  + '"'+REPLACE(ISNULL(CONVERT(varchar(max),t.BallastCountPerUoM),''),'"','""')+'",'
  + '"'+CONVERT(varchar(10),t.Channels)+'",'
  -- The whole Parameters cell. The space layout reads the [w,h,d] a type already
  -- states from it, so a size somebody has written into the workbook is drawn
  -- and patched back unchanged instead of being replaced by a datasheet figure.
  + '"'+REPLACE(ISNULL(t.Parameters,''),'"','""')+'",'
  -- to be confirmed, as the workbook has it, so the space layout can hatch it
  + '"'+ISNULL(CONVERT(varchar(10),t.IsTBC),'')+'",'
  + '"'+ISNULL(CONVERT(varchar(10),t.IsPropertiesTBC),'')+'",'
  -- free text a designer uses to say which PositionTypes a driver is for
  -- ("For A2, A6 type's"); the tool reads it loosely. Line breaks flattened.
  + '"'+REPLACE(REPLACE(REPLACE(ISNULL(CONVERT(varchar(max),t.Details),''),'"','""'),CHAR(13),' '),CHAR(10),' ')+'",'
  + '"'+REPLACE(REPLACE(REPLACE(ISNULL(CONVERT(varchar(max),t.Description),''),'"','""'),CHAR(13),' '),CHAR(10),' ')+'",'
  + '"'+REPLACE(REPLACE(REPLACE(ISNULL(CONVERT(varchar(max),t.InternalNotesText),''),'"','""'),CHAR(13),' '),CHAR(10),' ')+'",'
  + '"'+REPLACE(REPLACE(REPLACE(ISNULL(CONVERT(varchar(max),t.ExternalNotesText),''),'"','""'),CHAR(13),' '),CHAR(10),' ')+'",'
  + '"'+REPLACE(ISNULL(CONVERT(varchar(max),t.ExtRef),''),'"','""')+'"'
  ), @NL) WITHIN GROUP (ORDER BY t.Ref)
FROM (SELECT Ref, Name, [MaxPower(W)], CurrentRange, [OutputVoltage(V)],
             [NodeMaxPower(W)], [NodeMaxForwardVoltage(fV)], NodeCurrent,
             ControlType, BallastCountPerUoM, Parameters, IsTBC, IsPropertiesTBC,
             Details, Description, InternalNotesText, ExternalNotesText, ExtRef,
             CASE WHEN ISNULL(Parameters,'') LIKE '%<%'
                    THEN LEN(Parameters) - LEN(REPLACE(Parameters,'<',''))
                  -- no direction markers: every comma separated entry is a node
                  WHEN ISNULL(Parameters,'') LIKE '%OP.%'
                    THEN LEN(REPLACE(REPLACE(Parameters,'{',''),'}',''))
                       - LEN(REPLACE(REPLACE(REPLACE(Parameters,'{',''),'}',''),',','')) + 1
                  -- No nodes stated. One is assumed rather than none: a 0CH type
                  -- cannot be sized against at all, and the tool replaces the
                  -- count from the datasheet when it fills the type in. NULL
                  -- would be worse than wrong - it makes the whole concatenated
                  -- row NULL, STRING_AGG drops it, and the type vanishes.
                  ELSE 1
             END AS Channels
      FROM #ElementTypes
      WHERE ISNULL(Parameters,'') LIKE '%<%'
         OR ISNULL(Parameters,'') LIKE '%OP.%'
      -- Placed as an Element on one of the hub Positions, whatever its
      -- Parameters say. A driver with no Parameters is not a non-driver, it is
      -- an unfinished one, and finishing it is what the tool is for: on branch
      -- 10568 all 16 driver types in use have the column empty, so the two rules
      -- above sent nothing at all and the panel had nothing to size against.
      -- Being used as a driver is the evidence; the empty column is the defect.
      -- a driver's parts, so their sizes, nodes and output voltage arrive too
         OR Ref IN (SELECT ChildTypeRef FROM #Compositions)
         OR Ref IN (SELECT DISTINCT E.TypeRef
                    FROM #Elements E
                    JOIN #CalculatedPositions CP ON CP.PositionRef = E.PositionRef
                    WHERE CP.PositionTypeRef IN
                          (SELECT TRIM(value) FROM STRING_SPLIT(@Container_TypeRef,',')))) t;

/* ---- 0b. requirement rows, for hubs that have fittings but no cables ----------------
   At tender stage there are Positions and no Links, so there is nothing to
   assign and both CSVs below come out empty. The fittings are still known, so
   the drivers can be counted from them instead.

   This is DJ 100053's job, but its body is not lifted in: {{>CalculatedPositions}}
   above already carries Quantity (with the parent-replaced-by-children rule),
   PositionLoad, PositionVf, PositionCurrent, SecondaryPowerType and an inherited
   Link_SecondaryPowerRef resolved through #LinkRequirements - which is the
   canonical inheritance, where 100053 hand-rolls its own COALESCE chain.

   Link_SecondaryPowerRef is the PSU-HUB Position, so it is the same hub the rest
   of this overlay keys on - but it is the raw Ref, while Pullzone is
   COALESCE(ExtRef,Ref). Joining to #Positions for the label is what stops a hub
   with an ExtRef silently producing an empty estimate.

   SecondaryPowerType 'N/A' is a provision or a mains feed, not a driver load, so
   it is excluded exactly as the tool excludes LV-PROV cables. */
IF OBJECT_ID('tempdb..#SPRequirements') IS NOT NULL DROP TABLE #SPRequirements;
SELECT
       COALESCE(NULLIF(h.ExtRef,''), h.Ref)        AS HubLabel,
       cp.Link_SecondaryPowerRef                   AS HubRef,
       L.Name                                      AS LocationName,
       cp.ControlTypeRef,
       COALESCE(P.ControlGroupText, P2.ControlGroupText, P3.ControlGroupText) AS ControlGrouptext,
       cp.PositionTypeRef,
       cp.SecondaryPowerType                       AS [CC/CV],
       MAX(pt.UoM)                                 AS UoM,  -- 'm' for linear, NULL for a count
       SUM(cp.Quantity)                            AS SumQuantity,
       NULLIF(MAX(cp.PositionVoltage),0)           AS CV_Voltage,
       NULLIF(MAX(cp.PositionCurrent),0)           AS CC_Current,
       NULLIF(SUM(cp.PositionVf),0)                AS SumVf,
       SUM(cp.PositionLoad)                        AS SumPower,
       -- V1.15: the channel columns DJ 100874 sends, so the tool can flag and size tunable / colour fittings
       MAX(ISNULL(pt.ControlAddressCount,0))       AS Unit_ControlAddressCount,
       MAX(ISNULL(pt.[SecondaryPowerNodes_+ve],0)) AS [SecondaryPowerNodes_+ve],
       MAX(ISNULL(pt.[SecondaryPowerNodes_-ve],0)) AS [SecondaryPowerNodes_-ve]
INTO #SPRequirements
FROM #CalculatedPositions cp
JOIN #Positions h ON h.Ref = cp.Link_SecondaryPowerRef
  AND h.TypeRef IN (SELECT TRIM(value) FROM STRING_SPLIT(@Container_TypeRef,','))
LEFT JOIN #Positions P  ON P.Ref  = cp.PositionRef
LEFT JOIN #Positions P2 ON P2.Ref = P.ContextRef
LEFT JOIN #Positions P3 ON P3.Ref = P2.ContextRef
LEFT JOIN #Locations L  ON L.Ref  = cp.LocationRef
LEFT JOIN #PositionTypes pt ON pt.Ref = cp.PositionTypeRef
WHERE cp.Quantity > 0 AND cp.SecondaryPowerType IN ('CC','CV')
GROUP BY COALESCE(NULLIF(h.ExtRef,''), h.Ref), cp.Link_SecondaryPowerRef, L.Name,
         cp.ControlTypeRef, COALESCE(P.ControlGroupText, P2.ControlGroupText, P3.ControlGroupText),
         cp.PositionTypeRef, cp.SecondaryPowerType;

/* ---- 1. hubs: label (as the CSVs key on) -> Position Ref (as the overlay keys on) ----
   Pullzone in both CSVs is COALESCE(ExtRef,Ref) - the readable label. An overlay
   row must key on the Position Ref, which only resolves inside its own set. Match
   the two rather than assuming either.

   A hub is anywhere cables OR drivers OR fittings live, so the three sources are
   UNIONed - plus every Position of a hub type, even one nothing points at yet:
   laying out an empty hub is the first thing done with it. Taking only the form's Pullzones hid exactly the hubs that need the
   tool most: a hub with cables and no drivers got no launcher, because it has no
   driver rows to be found in, and a tender hub with neither got none either. */
IF OBJECT_ID('tempdb..#Hubs') IS NOT NULL DROP TABLE #Hubs;
SELECT DISTINCT
       f.Pullzone                                  AS HubLabel,
       COALESCE(p.Ref, f.Pullzone)                 AS HubRef
INTO #Hubs
FROM (SELECT DISTINCT Pullzone FROM #DriverAssignmentForm WHERE ISNULL(Pullzone,'')<>''
      UNION
      SELECT DISTINCT PullZone FROM #LinkAllocation
      WHERE ISNULL(PullZone,'')<>''
        AND PullzoneTypeRef IN (SELECT TRIM(value) FROM STRING_SPLIT(@Container_TypeRef,','))
      UNION
      SELECT DISTINCT HubLabel FROM #SPRequirements
      UNION
      SELECT DISTINCT COALESCE(NULLIF(ExtRef,''), Ref) FROM #Positions
      WHERE TypeRef IN (SELECT TRIM(value) FROM STRING_SPLIT(@Container_TypeRef,','))) f
OUTER APPLY (
    SELECT TOP 1 p.Ref
    FROM #Positions p
    WHERE COALESCE(NULLIF(p.ExtRef,''), p.Ref) = f.Pullzone
      AND p.TypeRef IN (SELECT TRIM(value) FROM STRING_SPLIT(@Container_TypeRef,','))
) p;

/* ---- 2. the two CSVs, per hub -------------------------------------------------------
   Every field quoted and internal quotes doubled - always valid, never needs a
   delimiter test. Column order is the DataJoins' own, so an exported CSV round
   trips back into the standalone tool unchanged. Rows are CRLF separated; the
   handler asserts the line breaks survived. */
IF OBJECT_ID('tempdb..#FormCsv') IS NOT NULL DROP TABLE #FormCsv;
SELECT f.Pullzone AS HubLabel,
  '"Pullzone","ParentElementRef","ElementRef","ElementName","ElementTypeRef","ElementTypeName","CurrentNodePowerInfo","Node","ToEntityType","ToEntityRefs","ControlGroup"'
+ @NL + STRING_AGG(CONVERT(varchar(max),
    '"'+REPLACE(ISNULL(CONVERT(varchar(max),f.Pullzone),''),'"','""')+'",'
  + '"'+REPLACE(ISNULL(CONVERT(varchar(max),f.ParentElementRef),''),'"','""')+'",'
  + '"'+REPLACE(ISNULL(CONVERT(varchar(max),f.ElementRef),''),'"','""')+'",'
  + '"'+REPLACE(ISNULL(CONVERT(varchar(max),f.ElementName),''),'"','""')+'",'
  + '"'+REPLACE(ISNULL(CONVERT(varchar(max),f.ElementTypeRef),''),'"','""')+'",'
  + '"'+REPLACE(ISNULL(CONVERT(varchar(max),f.ElementTypeName),''),'"','""')+'",'
  + '"'+REPLACE(ISNULL(CONVERT(varchar(max),f.CurrentNodePowerInfo),''),'"','""')+'",'
  + '"'+REPLACE(ISNULL(CONVERT(varchar(max),f.Node),''),'"','""')+'",'
  + '"'+REPLACE(ISNULL(CONVERT(varchar(max),f.ToEntityType),''),'"','""')+'",'
  + '"'+REPLACE(ISNULL(CONVERT(varchar(max),f.ToEntityRefs),''),'"','""')+'",'
  + '"'+REPLACE(ISNULL(CONVERT(varchar(max),f.ControlGroup),''),'"','""')+'"'
  ), @NL) WITHIN GROUP (ORDER BY f.ElementRef, f.Node) AS Csv
INTO #FormCsv
FROM #DriverAssignmentForm f
WHERE ISNULL(f.Pullzone,'')<>''
GROUP BY f.Pullzone;

IF OBJECT_ID('tempdb..#LinkCsv') IS NOT NULL DROP TABLE #LinkCsv;
SELECT l.PullZone AS HubLabel,
  '"IsAllocated","PullZone","PullzoneTypeRef","ControlGroupText","LinkRef","LinkTypeRef",'
+ '"LinkSumPower(W)","LinkCurrent","LinkVoltage(V)","LinkForwardVoltage(Vf)","ToLocationName",'
+ '"PositionType","ThreadCount","SecondaryPowerType","ControlType"'
+ @NL + STRING_AGG(CONVERT(varchar(max),
    '"'+REPLACE(ISNULL(CONVERT(varchar(max),l.IsAllocated),''),'"','""')+'",'
  + '"'+REPLACE(ISNULL(CONVERT(varchar(max),l.PullZone),''),'"','""')+'",'
  + '"'+REPLACE(ISNULL(CONVERT(varchar(max),l.PullzoneTypeRef),''),'"','""')+'",'
  + '"'+REPLACE(ISNULL(CONVERT(varchar(max),l.ControlGroupText),''),'"','""')+'",'
  + '"'+REPLACE(ISNULL(CONVERT(varchar(max),l.LinkRef),''),'"','""')+'",'
  + '"'+REPLACE(ISNULL(CONVERT(varchar(max),l.LinkTypeRef),''),'"','""')+'",'
  + '"'+REPLACE(ISNULL(CONVERT(varchar(max),l.[LinkSumPower(W)]),''),'"','""')+'",'
  + '"'+REPLACE(ISNULL(CONVERT(varchar(max),l.LinkCurrent),''),'"','""')+'",'
  + '"'+REPLACE(ISNULL(CONVERT(varchar(max),l.[LinkVoltage(V)]),''),'"','""')+'",'
  + '"'+REPLACE(ISNULL(CONVERT(varchar(max),l.[LinkForwardVoltage(Vf)]),''),'"','""')+'",'
  + '"'+REPLACE(ISNULL(CONVERT(varchar(max),l.ToLocationName),''),'"','""')+'",'
  + '"'+REPLACE(ISNULL(CONVERT(varchar(max),l.PositionType),''),'"','""')+'",'
  + '"'+REPLACE(ISNULL(CONVERT(varchar(max),l.ThreadCount),''),'"','""')+'",'
  + '"'+REPLACE(ISNULL(CONVERT(varchar(max),l.SecondaryPowerType),''),'"','""')+'",'
  + '"'+REPLACE(ISNULL(CONVERT(varchar(max),l.ControlType),''),'"','""')+'"'
  ), @NL) WITHIN GROUP (ORDER BY l.LinkRef) AS Csv
INTO #LinkCsv
FROM #LinkAllocation l
WHERE l.PullzoneTypeRef IN (SELECT TRIM(value) FROM STRING_SPLIT(@Container_TypeRef,','))
  AND ISNULL(l.PullZone,'')<>''
GROUP BY l.PullZone;

/* ---- 2b. the assessment CSV, for every hub with Positions --------------------------
   Sent whether or not the hub has cables. The tool shows the cables and the
   estimate from Positions as two interchangeable views of the same hub, and
   putting them side by side is how a mismatch is spotted. Which view it opens on
   is still decided from the payload: cables if there are any, the estimate if not. */
IF OBJECT_ID('tempdb..#DataCsv') IS NOT NULL DROP TABLE #DataCsv;
SELECT r.HubLabel,
  '"Link_SecondaryPowerRef","LocationName","ControlTypeRef","ControlGrouptext","PositionTypeRef",'
+ '"SumQuantity","CC/CV","CV_Voltage","CC_Current","SumVf","SumPower","UoM",'
+ '"Unit_ControlAddressCount","SecondaryPowerNodes_+ve","SecondaryPowerNodes_-ve","MAX_SecondaryPowerNodes"'
+ @NL + STRING_AGG(CONVERT(varchar(max),
    '"'+REPLACE(ISNULL(CONVERT(varchar(max),r.HubRef),''),'"','""')+'",'
  + '"'+REPLACE(ISNULL(CONVERT(varchar(max),r.LocationName),''),'"','""')+'",'
  + '"'+REPLACE(ISNULL(CONVERT(varchar(max),r.ControlTypeRef),''),'"','""')+'",'
  + '"'+REPLACE(ISNULL(CONVERT(varchar(max),r.ControlGrouptext),''),'"','""')+'",'
  + '"'+REPLACE(ISNULL(CONVERT(varchar(max),r.PositionTypeRef),''),'"','""')+'",'
  + '"'+REPLACE(ISNULL(CONVERT(varchar(max),r.SumQuantity),''),'"','""')+'",'
  + '"'+REPLACE(ISNULL(CONVERT(varchar(max),r.[CC/CV]),''),'"','""')+'",'
  + '"'+REPLACE(ISNULL(CONVERT(varchar(max),r.CV_Voltage),''),'"','""')+'",'
  + '"'+REPLACE(ISNULL(CONVERT(varchar(max),r.CC_Current),''),'"','""')+'",'
  + '"'+REPLACE(ISNULL(CONVERT(varchar(max),r.SumVf),''),'"','""')+'",'
  + '"'+REPLACE(ISNULL(CONVERT(varchar(max),r.SumPower),''),'"','""')+'",'
  + '"'+REPLACE(ISNULL(CONVERT(varchar(max),r.UoM),''),'"','""')+'",'
  + '"'+CONVERT(varchar(20),r.Unit_ControlAddressCount)+'",'
  + '"'+CONVERT(varchar(20),r.[SecondaryPowerNodes_+ve])+'",'
  + '"'+CONVERT(varchar(20),r.[SecondaryPowerNodes_-ve])+'",'
  + '"'+CONVERT(varchar(20),IIF(r.[SecondaryPowerNodes_+ve]>r.[SecondaryPowerNodes_-ve],r.[SecondaryPowerNodes_+ve],r.[SecondaryPowerNodes_-ve]))+'"'
  ), @NL) WITHIN GROUP (ORDER BY r.ControlGrouptext, r.PositionTypeRef) AS Csv
INTO #DataCsv
FROM #SPRequirements r
GROUP BY r.HubLabel;

/* ---- 2c. TBC flags on the hub's Elements ----------------------------------------------
   Only the Elements with a flag set, so a hub with none sends nothing. The space
   layout hatches these and lets the flag be set or cleared, and patches it. */
IF OBJECT_ID('tempdb..#TbcCsv') IS NOT NULL DROP TABLE #TbcCsv;
SELECT f.Pullzone AS HubLabel,
  '"ElementRef","IsTBC","IsPropertiesTBC"'
+ @NL + STRING_AGG(CONVERT(varchar(max),
    '"'+REPLACE(e.Ref,'"','""')+'",'
  + '"'+ISNULL(CONVERT(varchar(10),e.IsTBC),'')+'",'
  + '"'+ISNULL(CONVERT(varchar(10),e.IsPropertiesTBC),'')+'"'
  ), @NL) AS Csv
INTO #TbcCsv
FROM (SELECT DISTINCT Pullzone, ElementRef FROM #DriverAssignmentForm WHERE ISNULL(Pullzone,'')<>'') f
JOIN #Elements e ON e.Ref = f.ElementRef
WHERE NULLIF(NULLIF(CONVERT(varchar(10),e.IsTBC),''),'0') IS NOT NULL
   OR NULLIF(NULLIF(CONVERT(varchar(10),e.IsPropertiesTBC),''),'0') IS NOT NULL
GROUP BY f.Pullzone;

/* ---- 2d. parts, and each driver Element's own Parameters ----------------------------
   The parts are page-level, like the type library. The hub rows are per hub:
   the hub's bays, separated bays, and every driver's placement, as-placed size
   and junction boxes, so a layout the patch saved can be drawn again. */
DECLARE @CompCsv varchar(max);
SELECT @CompCsv = '"ParentTypeRef","ChildTypeRef","Quantity","SortOrder"'
+ @NL + STRING_AGG(CONVERT(varchar(max),
    '"'+REPLACE(c.ParentTypeRef,'"','""')+'",'
  + '"'+REPLACE(c.ChildTypeRef,'"','""')+'",'
  + '"'+CONVERT(varchar(20),c.Quantity)+'",'
  + '"'+CONVERT(varchar(20),c.SortOrder)+'"'
  ), @NL) WITHIN GROUP (ORDER BY c.ParentTypeRef, c.SortOrder)
FROM #Compositions c;

-- Its own table: STRING_AGG cannot hold a subquery. UNION keeps one row per Ref, so the join cannot multiply rows.
IF OBJECT_ID('tempdb..#Cabled') IS NOT NULL DROP TABLE #Cabled;
SELECT lm.FromLinkEndContextRef AS Ref INTO #Cabled FROM #LinksMap lm WHERE ISNULL(lm.IsDeleted,'')=''
UNION
SELECT c.ContextRef FROM #LinksMap lm JOIN #Elements c ON c.Ref = lm.FromLinkEndContextRef
WHERE ISNULL(lm.IsDeleted,'')='';

IF OBJECT_ID('tempdb..#ElemCsv') IS NOT NULL DROP TABLE #ElemCsv;
SELECT x.HubLabel,
  '"Ref","Kind","ContextRef","Parameters","ContextParameters","Quantity","TypeRef","Name","Cabled"'
+ @NL + STRING_AGG(CONVERT(varchar(max),
    '"'+REPLACE(x.Ref,'"','""')+'",'
  + '"'+x.Kind+'",'
  + '"'+REPLACE(ISNULL(x.ContextRef,''),'"','""')+'",'
  + '"'+REPLACE(ISNULL(x.Parameters,''),'"','""')+'",'
  + '"'+REPLACE(ISNULL(x.ContextParameters,''),'"','""')+'",'
  + '"'+ISNULL(CONVERT(varchar(20),x.Quantity),'')+'",'
  + '"'+REPLACE(ISNULL(x.TypeRef,''),'"','""')+'",'
  + '"'+REPLACE(ISNULL(x.Name,''),'"','""')+'",'
  -- V1.17: a live cable leaves it or one of its parts, so the tool leaves the hub's drivers alone
  + '"'+CASE WHEN cb.Ref IS NULL THEN '0' ELSE '1' END+'"'
  ), @NL) AS Csv
INTO #ElemCsv
FROM (
  -- the hub row: which bays it holds and each one's size and start
  SELECT h.HubLabel, h.HubRef AS Ref, CONVERT(varchar(10),'hub') AS Kind,
         CONVERT(nvarchar(200), NULL) AS ContextRef, p.Parameters, CONVERT(nvarchar(max), NULL) AS ContextParameters,
         CONVERT(decimal(18,4), NULL) AS Quantity, CONVERT(nvarchar(200), NULL) AS TypeRef, CONVERT(nvarchar(400), NULL) AS Name
  FROM #Hubs h JOIN #Positions p ON p.Ref = h.HubRef
  UNION ALL
  -- a bay separated into an enclosure Element of its own
  SELECT h.HubLabel, e.Ref, 'bay', e.ContextRef, e.Parameters, e.ContextParameters, e.Quantity, e.TypeRef, e.Name
  FROM #Hubs h JOIN #Elements e ON e.ContextRef = h.HubRef AND e.TypeRef LIKE 'ET-PSU-ENC%'
  UNION ALL
  -- Everything in the hub, whatever it is and whatever it states. An early design
  -- records "4 of this driver in this hub" with no cables, and the driver form is
  -- built from cables, so set 106449's 18 hub Elements never reached it. A row
  -- with no placement lands in the tool's tray; one with a placement is drawn.
  SELECT h.HubLabel, e.Ref, 'element', e.ContextRef, e.Parameters, e.ContextParameters, e.Quantity, e.TypeRef, e.Name
  FROM #Hubs h JOIN #Elements e ON e.ContextRef = h.HubRef AND e.TypeRef NOT LIKE 'ET-PSU-ENC%'
  UNION
  -- inside a bay that was separated into an enclosure Element
  SELECT h.HubLabel, e.Ref, 'element', e.ContextRef, e.Parameters, e.ContextParameters, e.Quantity, e.TypeRef, e.Name
  FROM #Hubs h
  JOIN #Elements b ON b.ContextRef = h.HubRef AND b.TypeRef LIKE 'ET-PSU-ENC%'
  JOIN #Elements e ON e.ContextRef = b.Ref
  UNION
  -- and the form's drivers wherever they sit, as before
  SELECT f.Pullzone, e.Ref, 'element', e.ContextRef, e.Parameters, e.ContextParameters, e.Quantity, e.TypeRef, e.Name
  FROM (SELECT DISTINCT Pullzone, ElementRef FROM #DriverAssignmentForm WHERE ISNULL(Pullzone,'')<>'') f
  JOIN #Elements e ON e.Ref = f.ElementRef
) x
LEFT JOIN #Cabled cb ON cb.Ref = x.Ref
GROUP BY x.HubLabel;

/* ---- 3. the handler -----------------------------------------------------------------
   Self-built panel, not the Bootstrap modal: no dependency on SysEx modal ids,
   full width for a real application, and it cannot collide with a markdown modal
   already open. Redefined on every click - see the no-guard note in internal notes. */
DECLARE @JS varchar(max) =
 'var TOOL_ORIGIN=''' + @ToolOrigin + ''';'
+'var TOOL_PATH=''' + @ToolPath + ''';'
+'window.__datOpen=function(ref,hub,ver){'
+'var src=TOOL_ORIGIN+TOOL_PATH+''?parentOrigin=''+encodeURIComponent(location.origin);'
+'var f=document.getElementById(''datf_''+ref);'
+'var l=document.getElementById(''datl_''+ref);'
+'var d=document.getElementById(''data_''+ref);'
+'if(!f||!l){IWalertmessage(''No data block for ''+ref);return;}'
+'var form=f.textContent,links=l.textContent,assess=d?d.textContent:'''';'
+'var tb=document.getElementById(''datb_''+ref),tbc=tb?tb.textContent:'''';'
+'var tp=document.getElementById(''datc_''+ref),comps=tp?tp.textContent:'''';'
+'var te=document.getElementById(''date_''+ref),elems=te?te.textContent:'''';'
 -- The CSVs must keep their line breaks. If they are ever collapsed the tool
 -- reports a column error; catch it here, where the message can name the cause.
 -- Each block is only checked when it HAS content: the form is empty on a hub
 -- with no drivers, and links are empty on a tender hub, which is the case the
 -- assessment covers. All of them are empty on a hub nothing points at yet, and
 -- the tool opens that as an empty hub. Nested ifs, not && - see the note below.
+'if(links!==''''){if(links.indexOf(''\n'')===-1){'
+'IWalertmessage(''Driver tool: links CSV for ''+ref+'' has no line breaks - check the overlay writer.'');return;}}'
+'if(assess!==''''){if(assess.indexOf(''\n'')===-1){'
+'IWalertmessage(''Driver tool: requirement CSV for ''+ref+'' has no line breaks - check the overlay writer.'');return;}}'
+'if(form!==''''){if(form.indexOf(''\n'')===-1){'
+'IWalertmessage(''Driver tool: driver CSV for ''+ref+'' has no line breaks - check the overlay writer.'');return;}}'
+'var back=document.createElement(''div'');'
+'back.style.cssText=''position:fixed;top:0;left:0;right:0;bottom:0;background:rgba(0,0,0,.5);z-index:20000'';'
+'var pan=document.createElement(''div'');'
+'pan.style.cssText=''position:fixed;top:3vh;left:3vw;right:3vw;bottom:3vh;background:#fff;'
+'border-radius:6px;z-index:20001;display:flex;flex-direction:column;overflow:hidden'';'
+'var bar=document.createElement(''div'');'
+'bar.style.cssText=''padding:6px 10px;border-bottom:1px solid #ddd;font:13px system-ui;'
+'display:flex;align-items:center;gap:10px;flex:0 0 auto'';'
+'var ti=document.createElement(''strong'');ti.textContent=''Driver assignment - ''+hub;'
+'var st=document.createElement(''span'');st.style.cssText=''color:#888'';st.textContent=''connecting...'';'
+'var xb=document.createElement(''button'');xb.textContent=''Close'';xb.className=''btn btn-outline-primary'';xb.style.cssText=''margin-left:auto'';'
+'bar.appendChild(ti);bar.appendChild(st);bar.appendChild(xb);'
+'var fr=document.createElement(''iframe'');'
+'fr.style.cssText=''flex:1 1 auto;border:0;width:100%'';'
+'fr.setAttribute(''allow'',''clipboard-write'');'
+'fr.src=src;'
+'pan.appendChild(bar);pan.appendChild(fr);'
+'document.body.appendChild(back);document.body.appendChild(pan);'
+'var dirty=0,ready=false;'
 -- If the frame never handshakes, say so rather than showing a blank panel.
 -- Usual causes: the tool has not shipped its embed entry, the origin is not in
 -- its allowlist, or the frame 404'd.
+'var watchdog=setTimeout(function(){if(!ready){st.textContent=''no response from tool - check console'';}},8000);'
+'function save(n,c){var u=URL.createObjectURL(new Blob([c],{type:''text/plain''}));'
+'var a=document.createElement(''a'');a.href=u;a.download=n;a.click();URL.revokeObjectURL(u);}'
+'function onMsg(e){'
+'if(e.source!==fr.contentWindow){return;}'
+'if(e.origin!==TOOL_ORIGIN){return;}'
+'var m=e.data;if(!m){return;}'
+'if(m.type===''dat:ready''){ready=true;clearTimeout(watchdog);st.textContent='''';'
+'var tlib=document.getElementById(''datt_''+ref);'
+'if(tlib){fr.contentWindow.postMessage({type:''dat:types'',version:1,types:tlib.textContent},TOOL_ORIGIN);}'
+'fr.contentWindow.postMessage({type:''dat:init'',version:1,overlay:''' + @OverlayVersion + ''','
+'form:form,links:links,assessment:assess,tbc:tbc,compositions:comps,elements:elems,focusZone:hub,'
+'context:{branchId:''' + @Branch + ''',systemSetId:ver,hubRef:ref,hubLabel:hub}},TOOL_ORIGIN);}'
+'if(m.type===''dat:dirty''){dirty=m.changeCount;st.textContent=dirty?dirty+'' unsaved'':'''';}'
+'if(m.type===''dat:error''){IWalertmessage(''Driver tool: ''+m.message);}'
+'if(m.type===''dat:export''){'
+'if(m.kind===''patch''){copyToClipboard(m.content);'
+'IWalertmessage(''Patch script copied - paste it into the Office Scripts editor'');}'
+'else{save(m.filename,m.content);IWalertmessage(''Exported ''+m.filename);}}}'
+'window.addEventListener(''message'',onMsg);'
 -- nested ifs, not &&, to keep the handler free of & for the HTML attribute
+'function shut(){if(dirty){if(!confirm(dirty+'' unsaved change(s). Close anyway?'')){return;}}'
+'clearTimeout(watchdog);window.removeEventListener(''message'',onMsg);back.remove();pan.remove();}'
+'xb.onclick=shut;back.onclick=shut;};';

/* ---- 4. overlay rows -----------------------------------------------------------------
   #SysEx_Overlay already exists and holds LinkPowerFlow's PowerData rows - we
   append rather than drop, so both sets of attributes ship in one overlay.

   The form CSV is LEFT JOINed and its block may be EMPTY - a hub with no drivers
   sends cables only and the tool sizes drivers from the type library. Empty, not
   a header row on its own: a header with no data rows is a parse error there,
   whereas blank is understood as "this hub has nothing yet". */

INSERT #SysEx_Overlay
SELECT 'Position', h.HubRef, '>DriverAssignment.Open',
   '<script type="text/plain" id="datf_'+h.HubRef+'">'+ISNULL(fc.Csv,'')+'</'+'script>'
 + '<script type="text/plain" id="datl_'+h.HubRef+'">'+ISNULL(lc.Csv,'')+'</'+'script>'
 + CASE WHEN dc.Csv IS NOT NULL THEN '<script type="text/plain" id="data_'+h.HubRef+'">'+dc.Csv+'</'+'script>' ELSE '' END
 + CASE WHEN tc.Csv IS NOT NULL THEN '<script type="text/plain" id="datb_'+h.HubRef+'">'+tc.Csv+'</'+'script>' ELSE '' END
 + CASE WHEN @CompCsv IS NOT NULL THEN '<script type="text/plain" id="datc_'+h.HubRef+'">'+@CompCsv+'</'+'script>' ELSE '' END
 + CASE WHEN ec.Csv IS NOT NULL THEN '<script type="text/plain" id="date_'+h.HubRef+'">'+ec.Csv+'</'+'script>' ELSE '' END
 + CASE WHEN @TypesCsv IS NOT NULL THEN '<script type="text/plain" id="datt_'+h.HubRef+'">'+@TypesCsv+'</'+'script>' ELSE '' END
 + '<a href="javascript:void(0)" class="btn btn-sm btn-primary" title="Assign drivers for this hub"'
 + ' onclick="'+@JS+'window.__datOpen('''+h.HubRef+''','''+h.HubLabel+''','''+@Ver+''');">'
 + 'Assign drivers</a>'
FROM #Hubs h
LEFT JOIN #FormCsv fc ON fc.HubLabel = h.HubLabel
LEFT JOIN #LinkCsv lc ON lc.HubLabel = h.HubLabel
LEFT JOIN #DataCsv dc ON dc.HubLabel = h.HubLabel
LEFT JOIN #TbcCsv tc ON tc.HubLabel = h.HubLabel
LEFT JOIN #ElemCsv ec ON ec.HubLabel = h.HubLabel;

-- A count, so the panel says something even before you click. A hub with no
-- cables says what it does have, since "0 drivers, 0 cables" would read as
-- nothing to do when there is a whole estimate waiting.
INSERT #SysEx_Overlay
SELECT 'Position', h.HubRef, 'DriverAssignment.Scope',
       CASE WHEN EXISTS (SELECT * FROM #LinkAllocation a WHERE a.PullZone=h.HubLabel)
              OR EXISTS (SELECT * FROM #DriverAssignmentForm d WHERE d.Pullzone=h.HubLabel)
            THEN CONVERT(varchar(10),(SELECT COUNT(DISTINCT ElementRef) FROM #DriverAssignmentForm d WHERE d.Pullzone=h.HubLabel))
               + ' drivers, '
               + CONVERT(varchar(10),(SELECT COUNT(*) FROM #LinkAllocation a WHERE a.PullZone=h.HubLabel)) + ' cables'
            WHEN EXISTS (SELECT * FROM #SPRequirements r WHERE r.HubLabel=h.HubLabel)
            THEN CONVERT(varchar(20),(SELECT CONVERT(decimal(10,1),SUM(SumQuantity)) FROM #SPRequirements r WHERE r.HubLabel=h.HubLabel))
               + ' units, no cables yet'
            ELSE 'empty - nothing points at this hub yet'
       END
FROM #Hubs h;

-- SQL FOOTER --
SELECT * FROM #SysEx_Overlay
