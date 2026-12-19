Pod::Spec.new do |s|
  s.name           = 'BackgroundUploader'
  s.version        = '1.0.0'
  s.summary        = 'Uploads files in the background'
  s.description    = 'Uploads files with a background URLSession so uploads continue after the app is suspended or terminated'
  s.author         = ''
  s.homepage       = 'https://docs.expo.dev/modules/'
  s.platforms      = {
    :ios => '15.1'
  }
  s.source         = { git: '' }
  s.static_framework = true
  s.swift_version  = '5.9'

  s.dependency 'ExpoModulesCore'

  # Swift/Objective-C compatibility
  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
  }

  s.source_files = "**/*.{h,m,mm,swift,hpp,cpp}"
end
