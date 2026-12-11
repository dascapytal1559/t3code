Pod::Spec.new do |s|
  s.name = 'T3ConfirmKey'
  s.version = '1.0.0'
  s.summary = 'Secure Enclave signing behind Face ID for T3 Fork confirm cards.'
  s.description = 'Makes a P-256 key in the Secure Enclave and signs a confirm card\'s statement with it after Face ID.'
  s.author = 'T3 Fork'
  s.homepage = 'https://github.com/dascapytal1559/t3code'
  s.platform = :ios, '18.0'
  s.source = { :path => '.' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.source_files = '*.swift'
end
