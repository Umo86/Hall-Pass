-- Existing packages can use the suggested handover until their team edits the template.
ALTER TABLE sponsorship_package_lines
  ADD COLUMN delivery_team text CHECK (delivery_team IN ('ops', 'marketing', 'both')),
  ADD COLUMN days_before integer CHECK (days_before BETWEEN 0 AND 730);

